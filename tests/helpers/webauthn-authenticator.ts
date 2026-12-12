// nexxo-fp: 1422ba42
// A software WebAuthn authenticator for integration tests. It produces real
// ES256 "none" attestations and assertions with node:crypto and a minimal CBOR
// encoder, so tests drive the real handlers and the real @simplewebauthn checks.
// Every field can be overridden to forge attacks (wrong origin, RP ID, flags...).
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

// ---------------------------------------------------------------------------
// Minimal CBOR encoder (RFC 8949): unsigned/negative ints, byte and text strings,
// arrays and maps. Enough for attestation objects and COSE keys.
// ---------------------------------------------------------------------------

export type CborValue = number | string | Uint8Array | CborValue[] | Map<CborValue, CborValue>;

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

export function cborEncode(value: CborValue): Buffer {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new Error("only integers are supported");
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  }
  if (typeof value === "string") {
    const bytes = Buffer.from(value, "utf8");
    return Buffer.concat([head(3, bytes.length), bytes]);
  }
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), Buffer.from(value)]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cborEncode)]);
  const parts: Buffer[] = [head(5, value.size)];
  for (const [k, v] of value) parts.push(cborEncode(k), cborEncode(v));
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------------------
// Authenticator
// ---------------------------------------------------------------------------

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export type StoredCredential = {
  id: Buffer;
  rpId: string;
  userHandle: string; // base64url, as in the creation options
  privateKey: KeyObject;
  cosePublicKey: Buffer;
  signCount: number;
};

/** Knobs for forging responses. Defaults produce a fully valid response. */
export type CeremonyOverrides = {
  origin?: string;
  rpId?: string;
  challenge?: string;
  type?: string;
  userPresent?: boolean;
  userVerified?: boolean;
  /** Registration only: reuse this credential id (e.g. someone else's). */
  credentialId?: Buffer;
  /** Assertions only: force the signature counter. */
  signCount?: number;
  /** Assertions only: replace the returned user handle (null to omit it). */
  userHandle?: string | null;
  /** Assertions only: corrupt the signature. */
  tamperSignature?: boolean;
};

export class SoftwareAuthenticator {
  readonly credentials: StoredCredential[] = [];
  /** When false the authenticator never counts (like synced passkeys, always 0). */
  constructor(
    readonly origin: string,
    private readonly counting = true,
  ) {}

  /** navigator.credentials.create() */
  createCredential(
    options: PublicKeyCredentialCreationOptionsJSON,
    o: CeremonyOverrides = {},
  ): RegistrationResponseJSON {
    const rpId = o.rpId ?? options.rp.id ?? new URL(this.origin).hostname;
    if (!options.pubKeyCredParams.some((p) => p.alg === -7)) throw new Error("RP does not accept ES256");
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const cosePublicKey = cborEncode(
      new Map<CborValue, CborValue>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ]),
    );
    const credential: StoredCredential = {
      id: o.credentialId ?? randomBytes(32),
      rpId,
      userHandle: options.user.id,
      privateKey,
      cosePublicKey,
      signCount: 0,
    };

    const credIdLen = Buffer.alloc(2);
    credIdLen.writeUInt16BE(credential.id.length);
    const authData = Buffer.concat([
      this.rpIdHashAndFlags(rpId, o, FLAG_AT),
      this.counterBytes(0),
      Buffer.alloc(16), // AAGUID: all zeros for a software authenticator
      credIdLen,
      credential.id,
      cosePublicKey,
    ]);
    const attestationObject = cborEncode(
      new Map<CborValue, CborValue>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    const clientDataJSON = this.clientData(o.type ?? "webauthn.create", o.challenge ?? options.challenge, o);
    this.credentials.push(credential);
    const id = b64url(credential.id);
    return {
      id,
      rawId: id,
      type: "public-key",
      response: {
        clientDataJSON,
        attestationObject: b64url(attestationObject),
        transports: ["internal"],
        publicKeyAlgorithm: -7,
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  /** navigator.credentials.get(). Uses `credential` or the newest one for the RP ID (discoverable). */
  getAssertion(
    options: PublicKeyCredentialRequestOptionsJSON,
    o: CeremonyOverrides & { credential?: StoredCredential } = {},
  ): AuthenticationResponseJSON {
    const rpId = o.rpId ?? options.rpId ?? new URL(this.origin).hostname;
    const credential = o.credential ?? this.credentials.findLast((c) => c.rpId === (options.rpId ?? rpId));
    if (!credential) throw new Error("no credential for this RP");
    if (this.counting) credential.signCount += 1;
    const authData = Buffer.concat([
      this.rpIdHashAndFlags(rpId, o, 0),
      this.counterBytes(o.signCount ?? (this.counting ? credential.signCount : 0)),
    ]);
    const clientDataJSON = this.clientData(o.type ?? "webauthn.get", o.challenge ?? options.challenge, o);
    let signature = sign("sha256", Buffer.concat([authData, sha256(Buffer.from(clientDataJSON, "base64url"))]), {
      key: credential.privateKey,
      dsaEncoding: "der",
    });
    if (o.tamperSignature) {
      signature = Buffer.from(signature);
      signature[signature.length - 1] ^= 0xff;
    }
    const id = b64url(credential.id);
    const userHandle = o.userHandle === undefined ? credential.userHandle : o.userHandle;
    return {
      id,
      rawId: id,
      type: "public-key",
      response: {
        clientDataJSON,
        authenticatorData: b64url(authData),
        signature: b64url(signature),
        ...(userHandle === null ? {} : { userHandle }),
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  private rpIdHashAndFlags(rpId: string, o: CeremonyOverrides, extra: number): Buffer {
    let flags = extra;
    if (o.userPresent ?? true) flags |= FLAG_UP;
    if (o.userVerified ?? true) flags |= FLAG_UV;
    return Buffer.concat([sha256(rpId), Buffer.from([flags])]);
  }

  private counterBytes(n: number): Buffer {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  }

  private clientData(type: string, challenge: string, o: CeremonyOverrides): string {
    return b64url(
      Buffer.from(JSON.stringify({ type, challenge, origin: o.origin ?? this.origin, crossOrigin: false })),
    );
  }
}
