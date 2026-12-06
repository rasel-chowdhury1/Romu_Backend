// Studio → audit-log read (GET /admin/audit-logs, M2).
export const ADMIN_AUDIT_DEFAULT_LIMIT = 20;
export const ADMIN_AUDIT_MAX_LIMIT = 50;
// `entityId` takes a comma-separated list of at most this many ids.
export const ADMIN_AUDIT_MAX_IDS = 20;

// Who an entry is shown as when no admin can be named.
export const SYSTEM_ACTOR = 'System'; // adminId null (system write, or the admin was deleted)
export const DELETED_ADMIN_ACTOR = 'Deleted admin'; // adminId set, but no such admin

// Entity labels when neither the live document nor a snapshot has a name.
export const DELETED_ENTITY_LABEL = {
  practice: 'Deleted practice',
  category: 'Deleted category',
  user: 'Deleted user',
} as const;
export const UNNAMED_USER_LABEL = 'Unnamed user';
