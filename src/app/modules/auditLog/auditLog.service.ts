import { ClientSession, Types } from 'mongoose';
import { AuditLog } from './auditLog.model';
import { AuditAction, AuditEntityType } from './auditLog.constants';

type Id = Types.ObjectId | string;

export interface TAuditEntry {
  entityType: AuditEntityType;
  entityId: Id;
  action: AuditAction;
  // Name snapshot (D4): practice title, category name or user display name.
  // Never an email.
  entityName?: string | null;
  // Before/after of what changed, e.g. { status: { from: 'draft', to: 'published' } }
  changes?: Record<string, unknown>;
}

// Every admin write records what it did. Pass the write's transaction
// session so the log commits (or rolls back) with the change itself.
const record = async (
  adminId: Id | null,
  entries: TAuditEntry | TAuditEntry[],
  session?: ClientSession,
) => {
  const list = Array.isArray(entries) ? entries : [entries];
  if (!list.length) return;
  // ordered: create() with a session requires it for several documents
  await AuditLog.create(
    list.map((e) => ({ ...e, adminId: adminId ?? null })),
    { session, ordered: true },
  );
};

// { field: { from, to } } for the fields whose value changed.
export const diff = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: string[],
) => {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const field of fields) {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if (String(from) !== String(to)) changes[field] = { from, to };
  }
  return changes;
};

export const auditLogService = {
  record,
};
