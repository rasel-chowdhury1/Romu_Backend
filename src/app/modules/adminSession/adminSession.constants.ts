// Claim that marks Content Studio tokens. App auth() rejects it.
export const ADMIN_TOKEN_KIND = 'admin';

export const ADMIN_ACCESS_TOKEN_EXPIRY = '15m';

// Same reuse rules as app sessions (authSession.constants).
export const REFRESH_REUSE_GRACE_SECONDS = 10;
export const MAX_PREVIOUS_REFRESH_HASHES = 10;

// httpOnly refresh cookie, sent only to the admin auth endpoints.
export const ADMIN_REFRESH_COOKIE = 'romu_admin_rt';
export const ADMIN_REFRESH_COOKIE_PATH = '/api/v1/admin/auth';
