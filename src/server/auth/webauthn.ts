// nexxo-fp: 28fa4cd3
// Thin layer over @simplewebauthn/server (v14) with this app's fixed policy:
// discoverable credentials, user verification required, "none" attestation.
// Every library failure becomes webauthn_verification_failed.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { HttpError } from "@/server/http/respond";
import { CHALLENGE_TTL_SECONDS, rpConfig, SUPPORTED_ALGORITHM_IDS } from "./config";
import { newChallengeBytes } from "./challenges";

const KNOWN_TRANSPORTS = new Set(["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"]);

export class WebAuthnFailure extends HttpError {
  constructor(readonly reason: string) {
    super("webauthn_verification_failed", "We could not verify your passkey.");
  }
}

/** Transports come from the client: keep only known values. */
export function sanitizeTransports(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.filter((t): t is string => typeof t === "string" && KNOWN_TRANSPORTS.has(t)))];
}

export function webauthnUserIdBytes(webauthnUserId: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(webauthnUserId, "base64url"));
}

export async function registrationOptions(input: {
  userName: string;
  userDisplayName: string;
  userID: Uint8Array<ArrayBuffer>;
  excludeCredentialIds?: { id: string; transports: string[] }[];
}): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const { rpID, rpName } = rpConfig();
  return generateRegistrationOptions({
    rpName,
    rpID,
    userName: input.userName,
    userDisplayName: input.userDisplayName,
    userID: input.userID,
    challenge: newChallengeBytes(),
    timeout: CHALLENGE_TTL_SECONDS * 1000,
    attestationType: "none",
    excludeCredentials: input.excludeCredentialIds ?? [],
    authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
    supportedAlgorithmIDs: SUPPORTED_ALGORITHM_IDS,
  });
}

export type VerifiedPasskey = {
  id: string;
  publicKey: Buffer;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
};

export async function verifyRegistration(
  response: RegistrationResponseJSON,
  expectedChallenge: string,
): Promise<VerifiedPasskey> {
  const { rpID, origin } = rpConfig();
  let result;
  try {
    result = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserPresence: true,
      requireUserVerification: true,
      supportedAlgorithmIDs: SUPPORTED_ALGORITHM_IDS,
    });
  } catch (err) {
    throw new WebAuthnFailure(reasonOf(err));
  }
  if (!result.verified) throw new WebAuthnFailure("registration not verified");
  const info = result.registrationInfo;
  if (!info.userVerified) throw new WebAuthnFailure("user not verified");
  return {
    id: info.credential.id,
    publicKey: Buffer.from(info.credential.publicKey),
    counter: info.credential.counter,
    transports: sanitizeTransports(response.response?.transports),
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
  };
}

/** Empty allowCredentials: the browser offers the user's discoverable passkeys. */
export async function authenticationOptions(): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const { rpID } = rpConfig();
  return generateAuthenticationOptions({
    rpID,
    allowCredentials: [],
    challenge: newChallengeBytes(),
    timeout: CHALLENGE_TTL_SECONDS * 1000,
    userVerification: "required",
  });
}

export async function verifyAuthentication(
  response: AuthenticationResponseJSON,
  expectedChallenge: string,
  credential: { id: string; publicKey: Buffer; counter: number; transports: string[] },
): Promise<{ newCounter: number; deviceType: string; backedUp: boolean }> {
  const { rpID, origin } = rpConfig();
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: credential.id,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports,
      },
      requireUserVerification: true,
    });
  } catch (err) {
    throw new WebAuthnFailure(reasonOf(err));
  }
  if (!result.verified) throw new WebAuthnFailure("bad signature");
  if (!result.authenticationInfo.userVerified) throw new WebAuthnFailure("user not verified");
  return {
    newCounter: result.authenticationInfo.newCounter,
    deviceType: result.authenticationInfo.credentialDeviceType,
    backedUp: result.authenticationInfo.credentialBackedUp,
  };
}

function reasonOf(err: unknown): string {
  return String((err as Error)?.message ?? err).slice(0, 200);
}
