import type { Conn } from '../db/client.ts';
import { db, t } from '../db/client.ts';
import type { Role } from '../domain/roles.ts';

/** Who is acting. The system actor is used by scheduled and import work. */
export type Actor = { id: string | null; label: string; role: Role | null };
export const SYSTEM: Actor = { id: null, label: 'System import', role: null };

export async function audit(actor: Actor, action: string, target?: { type: string; id: string } | null, detail: Record<string, unknown> = {}, conn: Conn = db) {
  await conn.insert(t.auditLog).values({
    actorId: actor.id,
    actorLabel: actor.label,
    action,
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    detail,
  });
}
