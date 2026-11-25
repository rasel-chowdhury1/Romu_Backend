export const VERIFICATION_PURPOSE = {
  EMAIL_VERIFY: 'email_verify',
  PASSWORD_RESET: 'password_reset',
  EMAIL_CHANGE: 'email_change',
} as const;

export type VerificationPurpose =
  (typeof VERIFICATION_PURPOSE)[keyof typeof VERIFICATION_PURPOSE];

// Wrong guesses allowed before a code is locked.
export const MAX_VERIFICATION_ATTEMPTS = 5;
// Minimum gap between two codes for the same user + purpose (20 s resend timer).
export const RESEND_COOLDOWN_SECONDS = 20;
// Old codes are removed this long after they expire.
export const VERIFICATION_CODE_TTL_SECONDS = 24 * 60 * 60;
