// nexxo-fp: 43f0d495
// Append-only audit trail (the table rejects UPDATE and DELETE).
import type { Db, Tx } from "@/server/db/client";
import { auditEvents } from "@/server/db/schema";
import type { RequestContext } from "@/server/http/respond";

export type AuditAction =
  | "auth.register"
  | "auth.login"
  | "auth.login_failed"
  | "auth.recover"
  | "auth.recover_failed"
  | "auth.passkey_added"
  | "auth.recovery_code_reset"
  | "auth.logout"
  | "wallet.transfer"
  | "wallet.transfer_rejected";

export async function recordAudit(
  q: Db | Tx,
  event: {
    action: AuditAction;
    actorUserId: string | null;
    subject?: string;
    metadata?: Record<string, unknown>;
    ctx?: RequestContext;
  },
): Promise<void> {
  await q.insert(auditEvents).values({
    action: event.action,
    actorUserId: event.actorUserId,
    subject: event.subject ?? null,
    metadata: event.metadata ?? {},
    ip: event.ctx?.ip ?? null,
    userAgent: event.ctx?.userAgent ?? null,
    requestId: event.ctx?.requestId ?? null,
  });
}
