// Studio → Users list (GET /admin/users).
export const ADMIN_USERS_DEFAULT_LIMIT = 10;
export const ADMIN_USERS_MAX_LIMIT = 100;
export const ADMIN_USERS_SEARCH_MAX = 100;

// Sortable fields; prefix with "-" for descending. Default: newest first.
export const ADMIN_USERS_SORT_FIELDS = ['createdAt', 'lastActiveAt', 'name', 'email'] as const;
export const ADMIN_USERS_SORTS = ADMIN_USERS_SORT_FIELDS.flatMap((f) => [f, `-${f}`] as const);
export const ADMIN_USERS_DEFAULT_SORT = '-createdAt';

export type AdminUsersSort = (typeof ADMIN_USERS_SORTS)[number];
