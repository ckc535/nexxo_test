// nexxo-fp: 9c02cea2
// Sign up, step 1: creation options and a challenge cookie.
import { startRegistration } from "@/server/auth/register";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(startRegistration));
