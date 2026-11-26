import crypto from 'crypto';
import httpStatus from 'http-status';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { OAuth2Client } from 'google-auth-library';
import AppError from '../../error/AppError';
import config from '../../config';
import { SocialProvider } from '../user/user.constants';

// What we trust from a provider after verifying its identity token.
export interface TVerifiedIdentity {
  provider: SocialProvider;
  providerUserId: string; // the token's `sub`
  email?: string;
  emailVerified: boolean;
  name?: string;
}

const APPLE_ISSUER = 'https://appleid.apple.com';
// Keys are fetched on first use and cached by jose.
const appleKeys = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
const googleClient = new OAuth2Client();

const notConfigured = (provider: string) =>
  new AppError(httpStatus.SERVICE_UNAVAILABLE, `${provider} sign-in is not configured`);

// The app sends the raw nonce; Apple puts its SHA-256 (hex) in the token.
// Binds the token to this sign-in attempt (no replaying a stolen token).
export const checkAppleNonce = (
  tokenNonce: unknown,
  rawNonce: string | undefined,
  required: boolean,
) => {
  if (!rawNonce) {
    if (required) throw new AppError(httpStatus.BAD_REQUEST, 'nonce is required for Apple sign-in');
    return;
  }
  const expected = crypto.createHash('sha256').update(rawNonce).digest('hex');
  if (typeof tokenNonce !== 'string' || tokenNonce !== expected) {
    throw new AppError(httpStatus.UNAUTHORIZED, 'Invalid Apple identity token');
  }
};

export const verifyAppleIdToken = async (
  idToken: string,
  rawNonce?: string,
): Promise<TVerifiedIdentity> => {
  if (!config.apple_client_ids.length) throw notConfigured('Apple');
  if (!rawNonce && config.apple_require_nonce) {
    checkAppleNonce(undefined, undefined, true);
  }

  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, appleKeys, {
      issuer: APPLE_ISSUER,
      audience: config.apple_client_ids,
    }));
  } catch {
    throw new AppError(httpStatus.UNAUTHORIZED, 'Invalid Apple identity token');
  }

  checkAppleNonce(payload.nonce, rawNonce, config.apple_require_nonce);

  return {
    provider: 'apple',
    providerUserId: String(payload.sub),
    // Apple may omit email after the first sign-in; the name is never in
    // the token (the app sends it on first sign-in).
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
  };
};

// Google sign-in doesn't use a nonce here; the parameter keeps the same
// signature as the Apple verifier.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const verifyGoogleIdToken = async (idToken: string, _nonce?: string): Promise<TVerifiedIdentity> => {
  if (!config.google_client_ids.length) throw notConfigured('Google');

  try {
    // Checks signature, expiry, issuer and audience.
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: config.google_client_ids,
    });
    const payload = ticket.getPayload();
    if (!payload?.sub) throw new Error('missing sub');

    return {
      provider: 'google',
      providerUserId: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified === true,
      name: payload.name,
    };
  } catch {
    throw new AppError(httpStatus.UNAUTHORIZED, 'Invalid Google identity token');
  }
};

export const socialVerify = {
  apple: verifyAppleIdToken,
  google: verifyGoogleIdToken,
};
