import { Types } from 'mongoose';
import { TAuditLog } from '../auditLog/auditLog.interface';
import { AuditEntityType } from '../auditLog/auditLog.constants';
import {
  DELETED_ADMIN_ACTOR,
  DELETED_ENTITY_LABEL,
  SYSTEM_ACTOR,
  UNNAMED_USER_LABEL,
} from './adminAuditLog.constants';
import { activityText, actorShortName } from './adminAuditLog.text';

export type AuditLogDoc = TAuditLog & { _id: Types.ObjectId };

export type LookupMaps = {
  admins: Map<string, { name: string }>;
  practices: Map<string, { title: string; type: string; deleted: boolean }>;
  categories: Map<string, { name: string }>;
  users: Map<string, { name: string | null }>;
};

const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

// Names written before entityName existed: step-1 user entries kept a
// `changes.name` string; created/deleted kept `after`/`before`; renames kept
// `{ name | title: { from, to } }`.
const legacyName = (changes: Record<string, unknown> | undefined) => {
  if (!changes) return undefined;
  const nested = (key: string, field: string) => {
    const value = changes[key];
    return value && typeof value === 'object' ? nonEmpty((value as Record<string, unknown>)[field]) : undefined;
  };
  return (
    nonEmpty(changes.name) ??
    nested('before', 'name') ??
    nested('after', 'name') ??
    nested('after', 'title') ??
    nested('name', 'to') ??
    nested('title', 'to')
  );
};

const actorOf = (log: AuditLogDoc, maps: LookupMaps) => {
  if (!log.adminId) return { id: null, name: SYSTEM_ACTOR, isAdmin: false };
  const id = String(log.adminId);
  const admin = maps.admins.get(id);
  return admin ? { id, name: admin.name, isAdmin: true } : { id, name: DELETED_ADMIN_ACTOR, isAdmin: false };
};

// The live name first (it may have changed since), then the snapshot, then
// older entries' before/after, then a generic label. Never a user's email.
const entityOf = (log: AuditLogDoc, maps: LookupMaps) => {
  const id = String(log.entityId);
  const type = log.entityType as AuditEntityType;
  const snapshot = nonEmpty(log.entityName) ?? legacyName(log.changes);

  if (type === 'practice') {
    const p = maps.practices.get(id);
    return {
      type,
      id,
      name: p?.title ?? snapshot ?? DELETED_ENTITY_LABEL.practice,
      deleted: !p || p.deleted,
      practiceType: p?.type ?? null,
    };
  }
  // A CSV export (M6) has no document of its own; nothing to look up.
  if (type === 'export') {
    return { type, id, name: `${nonEmpty(log.entityName) ?? 'Users'} export`, deleted: false, practiceType: null };
  }
  // A Terms / Privacy document (B9): the snapshot names it, e.g. "Privacy policy (LT)".
  if (type === 'legal') {
    return { type, id, name: nonEmpty(log.entityName) ?? 'Legal document', deleted: false, practiceType: null };
  }
  if (type === 'category') {
    const c = maps.categories.get(id);
    return { type, id, name: c?.name ?? snapshot ?? DELETED_ENTITY_LABEL.category, deleted: !c, practiceType: null };
  }
  const u = maps.users.get(id);
  const name = u ? (nonEmpty(u.name) ?? snapshot ?? UNNAMED_USER_LABEL) : (snapshot ?? DELETED_ENTITY_LABEL.user);
  return { type, id, name, deleted: !u, practiceType: null };
};

// Allow-list: the raw `changes` (media keys, before/after values) is never sent.
export const toAuditLogItem = (log: AuditLogDoc, maps: LookupMaps) => {
  const actor = actorOf(log, maps);
  return {
    id: String(log._id),
    action: log.action,
    createdAt: log.createdAt,
    actor: { id: actor.id, name: actor.name },
    entity: entityOf(log, maps),
    text: activityText(actorShortName(actor.name, actor.isAdmin), log.action, log.changes),
  };
};
