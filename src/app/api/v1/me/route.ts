// nexxo-fp: 39e938f1
// The signed-in user, session kind, wallet and passkey count.
import { me } from "@/server/auth/account";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const GET = handle(withRetryAfter(me));
