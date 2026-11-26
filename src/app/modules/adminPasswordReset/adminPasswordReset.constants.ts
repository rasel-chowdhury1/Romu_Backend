// "Forgot password?" links: valid 30 minutes, single use, stored hashed.
export const ADMIN_RESET_TOKEN_LIFETIME_MS = 30 * 60 * 1000;

// Per admin, on top of the per-IP rate limit: at most 3 links per 15 minutes,
// and none within 60 s of the previous one. Extra requests send nothing.
export const ADMIN_RESET_WINDOW_MINUTES = 15;
export const ADMIN_RESET_MAX_PER_WINDOW = 3;
export const ADMIN_RESET_COOLDOWN_SECONDS = 60;
