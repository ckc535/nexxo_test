// nexxo-fp: 021715cd
// Sign in, step 1: request options for discoverable passkeys.
import { startLogin } from "@/server/auth/login";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(startLogin));
