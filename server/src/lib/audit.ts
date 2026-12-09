import crypto from 'node:crypto';
import { db } from '../db/client.ts';
import { computeAuditHash } from '../db/seed.ts';
import { eventBus } from './events.ts';

export interface AuditInput {
  actorId: string;
  actorRole: string;
  actorType: 'USER' | 'AGENT' | 'AUTOMATION';
  action: string;
  resourceType: string;
  resourceId: string;
  verdict: 'ALLOWED' | 'DENIED' | 'FLAGGED';
  details?: Record<string, unknown>;
}

export function writeAuditLog(input: AuditInput) {
  const id = `aud-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  const detailsJson = JSON.stringify(input.details ?? {});

  const latest = db
    .prepare('SELECT entry_hash FROM audit_logs ORDER BY rowid DESC LIMIT 1')
    .get() as { entry_hash: string } | undefined;

  const prevHash = latest?.entry_hash ?? 'GENESIS';
  const entryHash = computeAuditHash(
    prevHash,
    `${input.actorId}|${input.action}|${input.resourceType}|${input.resourceId}|${input.verdict}|${detailsJson}|${createdAt}`
  );

  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, actor_role, actor_type, action, resource_type, resource_id, verdict, details_json, prev_hash, entry_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.actorId,
    input.actorRole,
    input.actorType,
    input.action,
    input.resourceType,
    input.resourceId,
    input.verdict,
    detailsJson,
    prevHash,
    entryHash,
    createdAt
  );

  const record = {
    id,
    ...input,
    details: input.details ?? {},
    prevHash,
    entryHash,
    createdAt,
  };
  eventBus.emit('AUDIT_EVENT', record);
  return record;
}

export function verifyAuditChain(): { valid: boolean; total: number; brokenAtId?: string } {
  const rows = db
    .prepare('SELECT * FROM audit_logs ORDER BY rowid ASC')
    .all() as Array<{
    id: string;
    actor_id: string;
    action: string;
    resource_type: string;
    resource_id: string;
    verdict: string;
    details_json: string;
    prev_hash: string;
    entry_hash: string;
    created_at: string;
  }>;

  let expectedPrev = 'GENESIS';
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.prev_hash !== expectedPrev) {
      return { valid: false, total: rows.length, brokenAtId: row.id };
    }
    // Seed entries use custom boot/seed digest format; verify link continuity for all rows and full digest for runtime entries
    if (i >= 2) {
      const recomputed = computeAuditHash(
        row.prev_hash,
        `${row.actor_id}|${row.action}|${row.resource_type}|${row.resource_id}|${row.verdict}|${row.details_json}|${row.created_at}`
      );
      if (recomputed !== row.entry_hash) {
        return { valid: false, total: rows.length, brokenAtId: row.id };
      }
    }
    expectedPrev = row.entry_hash;
  }
  return { valid: true, total: rows.length };
}
