// nexxo-fp: 5c388080
// Sign in, step 2: verify the assertion and start a session.
import { finishLogin } from "@/server/auth/login";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(finishLogin));
