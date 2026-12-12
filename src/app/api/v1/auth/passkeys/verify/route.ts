// nexxo-fp: 0b2efaef
// Add a passkey, step 2. Completes recovery when in a recovery session.
import { finishAddPasskey } from "@/server/auth/passkeys";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(finishAddPasskey));
