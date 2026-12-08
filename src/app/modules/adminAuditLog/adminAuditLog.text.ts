import { AUDIT_ACTION } from '../auditLog/auditLog.constants';

type Changes = Record<string, unknown> | undefined | null;
type Change = { from?: unknown; to?: unknown };

const changeOf = (changes: Changes, field: string): Change | undefined => {
  const value = changes?.[field];
  return value && typeof value === 'object' ? (value as Change) : undefined;
};

// Was there a value before this change? (added vs updated a file)
const hadValue = (changes: Changes, field: string) => {
  const from = changeOf(changes, field)?.from;
  return from !== undefined && from !== null && from !== '';
};

// Only the title (practice) or name/slug (category) changed.
const isRename = (changes: Changes) => {
  const keys = Object.keys(changes ?? {});
  return keys.length > 0 && keys.every((k) => k === 'title' || k === 'name' || k === 'slug');
};

// What the admin did, without the actor: "published", "updated the cover".
// The Overview row already names the practice, so the entity isn't repeated.
export const activityPhrase = (action: string, changes: Changes): string => {
  switch (action) {
    case AUDIT_ACTION.CREATED:
      return 'created';
    case AUDIT_ACTION.PUBLISHED:
      return 'published';
    case AUDIT_ACTION.UNPUBLISHED:
      return 'unpublished';
    case AUDIT_ACTION.AUDIO_UPLOADED: {
      const replaced = Object.keys(changes ?? {}).some((k) => hadValue(changes, k));
      return replaced ? 'replaced the audio' : 'uploaded the audio';
    }
    case AUDIT_ACTION.COVER_REPLACED:
      return hadValue(changes, 'coverUrl') ? 'updated the cover' : 'added the cover';
    case AUDIT_ACTION.ICON_REPLACED: {
      const icon = changeOf(changes, 'iconUrl');
      if (icon && !icon.to) return 'removed the icon'; // category "Remove"
      return hadValue(changes, 'iconUrl') ? 'updated the icon' : 'added the icon';
    }
    case AUDIT_ACTION.DESCRIPTION_EDITED:
      return 'edited the description';
    case AUDIT_ACTION.EDITED:
      return isRename(changes) ? 'renamed it' : 'edited the details';
    case AUDIT_ACTION.MOVED_CATEGORY: {
      const to = changes?.toCategoryName;
      return typeof to === 'string' && to ? `moved it to ${to}` : 'changed the category';
    }
    case AUDIT_ACTION.FEATURED:
      return 'featured it';
    case AUDIT_ACTION.UNFEATURED:
      return 'removed it from Featured';
    case AUDIT_ACTION.RECOMMENDED:
      return 'added it to Recommended';
    case AUDIT_ACTION.UNRECOMMENDED:
      return 'removed it from Recommended';
    case AUDIT_ACTION.DELETED: {
      const moved = changes?.movedCount;
      if (typeof moved === 'number' && moved > 0) {
        return `deleted it and moved ${moved} session${moved === 1 ? '' : 's'}`;
      }
      return 'deleted it';
    }
    case AUDIT_ACTION.USER_BLOCKED:
      return 'blocked';
    case AUDIT_ACTION.USER_UNBLOCKED:
      return 'unblocked';
    case AUDIT_ACTION.USER_DELETED:
      return 'deleted the account';
    // M6a. rowCount is set when the stream ends; completed false = cut off.
    case AUDIT_ACTION.USERS_EXPORTED: {
      const rows = changes?.rowCount;
      if (changes?.completed === true && typeof rows === 'number') {
        return `exported ${rows} user${rows === 1 ? '' : 's'}`;
      }
      return 'started a users export';
    }
    // M6b, same shape as M6a.
    case AUDIT_ACTION.PAYMENTS_EXPORTED: {
      const rows = changes?.rowCount;
      if (changes?.completed === true && typeof rows === 'number') {
        return `exported ${rows} payment${rows === 1 ? '' : 's'}`;
      }
      return 'started a payments export';
    }
    // B9. The entity name says which document and language.
    case AUDIT_ACTION.LEGAL_PUBLISHED:
      return 'published';
    case AUDIT_ACTION.LEGAL_UPDATED:
      return 'updated';
    default:
      return 'made a change';
  }
};

// "Rasel Chowdhury" → "Rasel"; "System" / "Deleted admin" stay whole.
export const actorShortName = (name: string, isAdmin: boolean) =>
  isAdmin ? name.trim().split(/\s+/)[0] || name : name;

export const activityText = (actor: string, action: string, changes: Changes) =>
  `${actor} ${activityPhrase(action, changes)}`;
