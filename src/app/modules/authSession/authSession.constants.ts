// Refresh-token lifetime; sliding (each refresh extends it).
export const REFRESH_TOKEN_DAYS = 30;
export const REMEMBER_ME_REFRESH_TOKEN_DAYS = 90;

// Access tokens are short-lived; the session check in auth() makes logout
// and revocation take effect immediately anyway.
export const DEFAULT_ACCESS_TOKEN_EXPIRY = '15m';

// A rotated-out refresh token presented again is treated as theft and revokes
// every session of the user, except within this window after the rotation,
// where it is most likely the app's own parallel refresh.
export const REFRESH_REUSE_GRACE_SECONDS = 10;

// How many rotated-out hashes a session remembers for reuse detection.
export const MAX_PREVIOUS_REFRESH_HASHES = 10;
