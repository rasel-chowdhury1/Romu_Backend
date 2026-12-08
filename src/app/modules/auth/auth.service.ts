import httpStatus from 'http-status';
import config from '../../config';
import AppError from '../../error/AppError';
import { otpSendEmail } from '../../utils/eamilNotifiacation';
import { hashSecret, upgradePasswordHash } from '../../utils/passwordHash';
import {
  createToken,
  TOKEN_PURPOSE,
  verifyToken,
} from '../../utils/tokenManage';
import { otpServices } from '../otp/otp.service';
import { VERIFICATION_PURPOSE } from '../verificationCode/verificationCode.constants';
import { User } from '../user/user.model';
import { USER_STATUS } from '../user/user.constants';
import { OTPVerifyAndCreateUserProps } from '../user/user.service';
import { authSessionService } from '../authSession/authSession.service';
import { TClientContext } from '../authSession/authSession.interface';
import { TLogin } from './auth.interface';
import { LOGIN_USER_NOT_FOUND } from './auth.constant';

// Login
const login = async (payload: TLogin & TClientContext) => {
  // Only active users: an unknown email and a blocked account get the same
  // message, so the response doesn't reveal whether an account exists.
  const user = await User.isUserActive(payload?.email);

  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, LOGIN_USER_NOT_FOUND);
  }

  // Apple/Google-only accounts have no password.
  if (!user.password || !(await User.isPasswordMatched(payload.password, user.password))) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Password does not match');
  }

  // Verified: move an old-cost hash to BCRYPT_SALT_ROUNDS (same password).
  await upgradePasswordHash(user, payload.password, `user ${user._id}`);

  if (!user.emailVerifiedAt) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Please verify your email before logging in',
    );
  }

  const { accessToken, refreshToken, deviceId } = await authSessionService.createSession(user, {
    device: payload.device,
    rememberMe: payload.rememberMe,
    timezone: payload.timezone,
  });

  return {
    user,
    accessToken,
    refreshToken,
    deviceId,
  };
};

// Logout: revokes the session the access token belongs to.
const logout = async ({ userId, sid }: { userId: string; sid: string }) => {
  await authSessionService.revokeSession(sid, userId);
};

// forgot Password by email
const forgotPasswordByEmail = async (email: string) => {
  const user = await User.isUserActive(email);

  if (!user || !user.emailVerifiedAt) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  const { code, expiresAt } = await otpServices.issueCode({
    userId: user._id,
    purpose: VERIFICATION_PURPOSE.PASSWORD_RESET,
  });

  const forgetToken = createToken({
    payload: {
      email: user.email,
      userId: user._id.toString(),
      purpose: TOKEN_PURPOSE.RESET_OTP,
    },
    access_secret: config.jwt_access_secret as string,
    expity_time: config.otp_token_expire_time as string | number,
  });

  process.nextTick(async () => {
    await otpSendEmail({
      sentTo: user.email,
      subject: 'Your one time otp for forget password',
      name: user.name || '',
      otp: code,
      expiredAt: expiresAt.toISOString(),
    });
  });

  return { forgetToken };
};

// forgot  Password Otp Match
const forgotPasswordOtpMatch = async ({
  otp,
  token,
}: OTPVerifyAndCreateUserProps) => {
  if (!token) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Token not found');
  }

  const decodeData = verifyToken({
    token,
    access_secret: config.jwt_access_secret as string,
  });

  if (!decodeData || decodeData.purpose !== TOKEN_PURPOSE.RESET_OTP) {
    throw new AppError(httpStatus.BAD_REQUEST, 'You are not authorised');
  }

  const user = await User.findById(decodeData.userId);

  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  const verified = await otpServices.verifyCode({
    userId: user._id,
    purpose: VERIFICATION_PURPOSE.PASSWORD_RESET,
    code: otp,
  });

  // The reset step consumes this exact code, so the token works once.
  const forgetOtpMatchToken = createToken({
    payload: {
      email: user.email,
      userId: user._id.toString(),
      codeId: verified._id.toString(),
      purpose: TOKEN_PURPOSE.RESET_VERIFIED,
    },
    access_secret: config.jwt_access_secret as string,
    expity_time: config.otp_token_expire_time as string | number,
  });

  return { forgetOtpMatchToken };
};

// Reset password
const resetPassword = async ({
  token,
  newPassword,
  confirmPassword,
}: {
  token: string;
  newPassword: string;
  confirmPassword: string;
}) => {
  if (newPassword !== confirmPassword) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Password does not match');
  }

  if (!token) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Token not found');
  }

  const decodeData = verifyToken({
    token,
    access_secret: config.jwt_access_secret as string,
  });

  if (
    !decodeData ||
    decodeData.purpose !== TOKEN_PURPOSE.RESET_VERIFIED ||
    !decodeData.codeId
  ) {
    throw new AppError(httpStatus.BAD_REQUEST, 'You are not authorised');
  }

  const { userId, codeId } = decodeData;

  const user = await User.findOne({ _id: userId, status: USER_STATUS.ACTIVE }).select('+password');

  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  // Consume before saving: of two parallel resets with the same token, only one wins.
  const consumed = await otpServices.consumeCode({
    codeId,
    userId,
    purpose: VERIFICATION_PURPOSE.PASSWORD_RESET,
  });

  if (!consumed) {
    throw new AppError(httpStatus.BAD_REQUEST, 'OTP not verified');
  }

  // Plain password on the document: the model's pre-save hook hashes it.
  user.password = newPassword;
  await user.save({ validateModifiedOnly: true });

  // Whoever had the old password is signed out everywhere.
  await authSessionService.revokeAllSessions(userId);

  return user;
};

// Change password: keeps the current session, signs out every other device.
const changePassword = async ({
  userId,
  sid,
  newPassword,
  oldPassword,
}: {
  userId: string;
  sid: string;
  newPassword: string;
  oldPassword: string;
}) => {
  const user = await User.IsUserExistById(userId);

  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }

  if (!user.password || !(await User.isPasswordMatched(oldPassword, user.password))) {
    throw new AppError(httpStatus.FORBIDDEN, 'Old password does not match');
  }

  const hashedPassword = await hashSecret(newPassword);

  const result = await User.findByIdAndUpdate(
    userId,
    { password: hashedPassword },
    { new: true }
  );

  await authSessionService.revokeAllSessions(userId, { exceptSessionId: sid });

  return result;
};

// Refresh: rotates the refresh token (see authSessionService.refreshSession).
const refreshToken = async ({
  refreshToken,
  timezone,
}: {
  refreshToken: string;
  timezone?: string;
}) => authSessionService.refreshSession(refreshToken, timezone);

export const authServices = {
  login,
  logout,
  forgotPasswordOtpMatch,
  changePassword,
  forgotPasswordByEmail,
  resetPassword,
  refreshToken,
};
