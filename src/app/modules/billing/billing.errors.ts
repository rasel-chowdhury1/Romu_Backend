// A signature or certificate chain didn't verify, or the payload is for
// another app (bundle id / package name). Never retried.
export class StoreVerificationError extends Error {}

// Store credentials (APPLE_* / GOOGLE_*) are missing.
export class StoreNotConfiguredError extends Error {}

// The store API failed or returned something unusable (network, 5xx, …).
// Notifications that hit this stay unprocessed and are retried.
export class StoreApiError extends Error {}
