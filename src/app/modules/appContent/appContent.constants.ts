export const DURATION_FILTERS = ['under10', 'over10'] as const;
export type DurationFilter = (typeof DURATION_FILTERS)[number];

export const POPULAR_PAGE_SIZE_DEFAULT = 20;
export const POPULAR_PAGE_SIZE_MAX = 50;
