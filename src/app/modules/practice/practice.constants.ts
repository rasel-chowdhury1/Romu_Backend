export const PRACTICE_TYPE = {
  MEDITATION: 'meditation',
  BREATHING: 'breathing',
} as const;

export const PRACTICE_STATUS = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
} as const;

export const MEDITATION_STYLES = ['guided', 'unguided'] as const;

// Every app-facing query starts from this: drafts and soft-deleted
// practices never reach the app (SPEC §8).
export const PUBLISHED_FILTER = {
  status: PRACTICE_STATUS.PUBLISHED,
  deletedAt: null,
} as const;

// "Under 10 min" / "10 min +" filters
export const SHORT_PRACTICE_MAX_SECONDS = 600;

// Session lengths offered for every breathing exercise (one shared list, not
// per exercise: the Studio's per-exercise toggle was dropped from the design).
export const BREATHING_LENGTH_MINUTES = [1, 3, 5] as const;

// Admin field limits
export const PRACTICE_TITLE_MAX = 60;
export const PRACTICE_DESCRIPTION_MAX = 240;
export const BREATHING_SUBTITLE_MAX = 60;
export const NARRATOR_NAME_MAX = 100;

export type PracticeType = (typeof PRACTICE_TYPE)[keyof typeof PRACTICE_TYPE];
export type PracticeStatus = (typeof PRACTICE_STATUS)[keyof typeof PRACTICE_STATUS];
export type MeditationStyle = (typeof MEDITATION_STYLES)[number];
