// Studio → Users list (GET /admin/users).
export const ADMIN_USERS_DEFAULT_LIMIT = 10;
export const ADMIN_USERS_MAX_LIMIT = 100;
export const ADMIN_USERS_SEARCH_MAX = 100;

// Sortable fields; prefix with "-" for descending. Default: newest first.
export const ADMIN_USERS_SORT_FIELDS = ['createdAt', 'lastActiveAt', 'name', 'email'] as const;
export const ADMIN_USERS_SORTS = ADMIN_USERS_SORT_FIELDS.flatMap((f) => [f, `-${f}`] as const);
export const ADMIN_USERS_DEFAULT_SORT = '-createdAt';

export type AdminUsersSort = (typeof ADMIN_USERS_SORTS)[number];

// M3. One status per user (blocked wins over the subscription), see
// adminUsers.subscription.ts. Also the keys of GET /admin/users/counts.
export const ADMIN_USER_SUBSCRIPTION_STATUSES = ['subscribed', 'on_trial', 'cancels', 'expired', 'blocked'] as const;
export type AdminUserSubscriptionStatus = (typeof ADMIN_USER_SUBSCRIPTION_STATUSES)[number];

// Plan column / filter: `trial` while the current subscription is a live trial.
export const ADMIN_USER_PLAN_FILTERS = ['monthly', 'yearly', 'trial'] as const;
export type AdminUserPlanFilter = (typeof ADMIN_USER_PLAN_FILTERS)[number];

// Joined filter, in whole UTC days like the Overview (D1).
export const ADMIN_USER_JOINED = ['30d', '90d', 'year'] as const;
export type AdminUserJoined = (typeof ADMIN_USER_JOINED)[number];
