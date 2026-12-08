// `export`: a Studio CSV export (D4); entityId is the export's own new id,
// changes = { filters, rowCount, completed }, never the exported data.
// `legal`: a Terms / Privacy document (B9); entityId is the settings document,
// changes = { type, language, length: { from, to } }, never the text.
export const AUDIT_ENTITY_TYPES = ['practice', 'category', 'user', 'export', 'legal'] as const;

// Stored as a plain string so new actions don't need a schema change;
// use these values when writing logs.
export const AUDIT_ACTION = {
  CREATED: 'created',
  PUBLISHED: 'published',
  UNPUBLISHED: 'unpublished',
  AUDIO_UPLOADED: 'audio_uploaded',
  COVER_REPLACED: 'cover_replaced',
  DESCRIPTION_EDITED: 'description_edited',
  MOVED_CATEGORY: 'moved_category',
  FEATURED: 'featured',
  DELETED: 'deleted',
  // Beyond the SPEC list: other field edits and the reverse of each toggle
  EDITED: 'edited',
  UNFEATURED: 'unfeatured',
  RECOMMENDED: 'recommended',
  UNRECOMMENDED: 'unrecommended',
  ICON_REPLACED: 'icon_replaced',
  USER_BLOCKED: 'user_blocked',
  USER_UNBLOCKED: 'user_unblocked',
  USER_DELETED: 'user_deleted',
  USERS_EXPORTED: 'users_exported',
  PAYMENTS_EXPORTED: 'payments_exported',
  LEGAL_PUBLISHED: 'legal_published',
  LEGAL_UPDATED: 'legal_updated',
} as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];
export type AuditAction = (typeof AUDIT_ACTION)[keyof typeof AUDIT_ACTION];
