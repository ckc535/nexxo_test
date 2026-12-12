// nexxo-fp: 1c3a3b0d
// Recovery: username + recovery code -> recovery session.
import { recover } from "@/server/auth/recover";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(recover));
