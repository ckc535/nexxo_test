// nexxo-fp: 0e0d791f
// Add a passkey, step 1 (full or recovery session).
import { startAddPasskey } from "@/server/auth/passkeys";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(startAddPasskey));
