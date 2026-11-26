// Content Studio → Meditation & Breathing
export const STUDIO_PAGE_SIZE = 8;

export const STATUS_FILTERS = ['all', 'published', 'draft'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const BULK_ACTIONS = ['publish', 'unpublish', 'delete'] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];
export const BULK_MAX_IDS = 100;

// Upload limits (audio: AUDIO_MAX_UPLOAD_MB in config)
export const COVER_MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const ICON_MAX_UPLOAD_BYTES = 1024 * 1024;

export const UPLOAD_FIELDS = { audio: 'audio', cover: 'cover', icon: 'icon' } as const;

// Why a practice can't be published / was skipped in a bulk action
export const SKIP_REASONS = {
  NOT_FOUND: 'not_found',
  NEEDS_AUDIO: 'needs_audio',
  NEEDS_COVER: 'needs_cover',
  ALREADY_PUBLISHED: 'already_published',
  ALREADY_DRAFT: 'already_draft',
} as const;
