// Password login: the same message (and status) for an unknown email and a
// blocked account, so the response doesn't reveal whether an account exists
// (client confirmed, SPEC §10).
export const LOGIN_USER_NOT_FOUND = 'User not found. Please contact support.';
