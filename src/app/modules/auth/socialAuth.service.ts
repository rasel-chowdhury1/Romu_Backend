import httpStatus from 'http-status';
import AppError from '../../error/AppError';
import { User } from '../user/user.model';
import { Language, SocialProvider, USER_ROLE, USER_STATUS } from '../user/user.constants';
import { authSessionService } from '../authSession/authSession.service';
import { TClientContext } from '../authSession/authSession.interface';
import { socialVerify } from './socialAuth.verify';

interface SocialSignInInput extends TClientContext {
  provider: SocialProvider;
  idToken: string;
  // Apple shares the user's name only on the first sign-in, and only with
  // the app, so the app forwards it.
  name?: string;
  // Raw nonce used for the Apple request (the token carries its SHA-256).
  nonce?: string;
  // Initial app language for a new account (from Accept-Language).
  language?: Language;
}

// Match by the provider account first, then by a provider-verified email
// (linking), otherwise create a verified user.
const socialSignIn = async ({ provider, idToken, name, nonce, language, ...context }: SocialSignInInput) => {
  const identity = await socialVerify[provider](idToken, nonce);
  const email = identity.email?.toLowerCase().trim();
  const displayName = name?.trim() || identity.name?.trim();
  const account = {
    provider,
    providerUserId: identity.providerUserId,
    providerEmail: email,
  };

  let isNewUser = false;
  let user = await User.findOne({
    socialAccounts: { $elemMatch: { provider, providerUserId: identity.providerUserId } },
  });

  if (!user && email) {
    const existing = await User.findOne({ email }).select('+password');

    if (existing && !identity.emailVerified) {
      throw new AppError(
        httpStatus.CONFLICT,
        'An account with this email already exists. Log in with your password first.',
      );
    }

    if (existing) {
      existing.socialAccounts!.push(account);
      if (!existing.emailVerifiedAt) {
        // A pending email/password signup for this address may have been
        // made by someone else: the provider just proved who owns the email,
        // so the unverified password must not keep working.
        existing.emailVerifiedAt = new Date();
        existing.password = undefined;
      }
      if (!existing.name && displayName) existing.name = displayName;
      await existing.save();
      user = existing;
    }
  }

  if (!user) {
    if (!email) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        'No email address was shared. Remove Romù from your Apple ID settings and try again.',
      );
    }
    if (!identity.emailVerified) {
      throw new AppError(httpStatus.BAD_REQUEST, 'This email address is not verified by the provider');
    }

    user = await User.create({
      email,
      name: displayName ?? '',
      role: USER_ROLE.USER,
      emailVerifiedAt: new Date(),
      socialAccounts: [account],
      ...(language && { language }),
    });
    isNewUser = true;
  } else if (!user.name && displayName) {
    user.name = displayName;
    await user.save();
  }

  if (user.status === USER_STATUS.BLOCKED) {
    throw new AppError(httpStatus.FORBIDDEN, 'This account is blocked');
  }

  const { accessToken, refreshToken, deviceId } = await authSessionService.createSession(
    user,
    context,
  );

  return { user, accessToken, refreshToken, deviceId, isNewUser };
};

export const socialAuthService = {
  socialSignIn,
};
