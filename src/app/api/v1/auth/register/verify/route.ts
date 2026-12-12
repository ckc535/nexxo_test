// nexxo-fp: 92bdbb06
// Sign up, step 2: verify the new passkey, create the account and sign in.
import { finishRegistration } from "@/server/auth/register";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(finishRegistration));
