// nexxo-fp: 7d3c9835
// Sign out: revoke the session and clear the cookie.
import { logout } from "@/server/auth/account";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(logout));
