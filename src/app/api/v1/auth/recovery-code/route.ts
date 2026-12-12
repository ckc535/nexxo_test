// nexxo-fp: 5dceb14f
// Replace the recovery code (full session).
import { resetRecoveryCode } from "@/server/auth/account";
import { handle } from "@/server/http/respond";
import { withRetryAfter } from "@/server/ratelimit/ratelimit";

export const POST = handle(withRetryAfter(resetRecoveryCode));
