// nexxo-fp: e82d2d10
// Passkey ceremonies in the browser (@simplewebauthn/browser v14), plus one place
// that turns any error from them or from the API into a sentence for the user.
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser";
import { api, ApiClientError } from "./api";
import type {
  AddPasskeyResponse,
  LoginVerifyResponse,
  RegisterOptionsRequest,
  RegisterVerifyResponse,
} from "@/shared/api";

export class PasskeyUnsupportedError extends Error {
  constructor() {
    super("This browser does not support passkeys. Try an up to date Chrome, Safari, Edge or Firefox.");
    this.name = "PasskeyUnsupportedError";
  }
}

function assertSupported(): void {
  if (!browserSupportsWebAuthn()) throw new PasskeyUnsupportedError();
}

/** Sign up: options, create the passkey, verify. Returns the user and the one-time recovery code. */
export async function signUpWithPasskey(input: RegisterOptionsRequest): Promise<RegisterVerifyResponse> {
  assertSupported();
  const optionsJSON = await api.registerOptions(input);
  const response = await startRegistration({ optionsJSON });
  return api.registerVerify(response);
}

/** Sign in with a discoverable passkey: no username needed. */
export async function signInWithPasskey(): Promise<LoginVerifyResponse> {
  assertSupported();
  const optionsJSON = await api.loginOptions();
  const response = await startAuthentication({ optionsJSON });
  return api.loginVerify(response);
}

/** Adds a passkey to the signed-in account. In a recovery session this also returns a new recovery code. */
export async function addPasskey(): Promise<AddPasskeyResponse> {
  assertSupported();
  const optionsJSON = await api.passkeyOptions();
  const response = await startRegistration({ optionsJSON });
  return api.passkeyVerify(response);
}

/** A user-facing sentence for any error thrown by the API client or a passkey ceremony. */
export function describeError(err: unknown): string {
  if (err instanceof ApiClientError) return err.message;
  if (err instanceof PasskeyUnsupportedError) return err.message;
  if (err instanceof WebAuthnError) {
    switch (err.code) {
      case "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED":
        return "This device already holds a passkey for this account.";
      case "ERROR_CEREMONY_ABORTED":
        return "The passkey prompt was closed. Try again when you are ready.";
      case "ERROR_INVALID_DOMAIN":
      case "ERROR_INVALID_RP_ID":
        return "Passkeys are not available on this address. Open the app on its main domain.";
      default:
        break;
    }
    if (err.name === "NotAllowedError") return "The passkey prompt was cancelled or timed out. Try again.";
    return err.message;
  }
  if (err instanceof Error && err.name === "NotAllowedError") {
    return "The passkey prompt was cancelled or timed out. Try again.";
  }
  return "Something went wrong. Try again.";
}
