import bcrypt from 'bcrypt';
import httpStatus from 'http-status';
import config from '../../config';
import AppError from '../../error/AppError';
import { otpSendEmail } from '../../utils/eamilNotifiacation';
import {
  createToken,
  TOKEN_PURPOSE,
  verifyToken,
} from '../../utils/tokenManage';
import { otpServices } from '../otp/otp.service';
import { VERIFICATION_PURPOSE } from '../verificationCode/verificationCode.constants';
import { TUser } from '../user/user.interface';
import { User } from '../user/user.model';
import { OTPVerifyAndCreateUserProps } from '../user/user.service';
import { TLogin } from './auth.interface';

const buildJwtPayload = (user: TUser) => ({
  userId: user._id.toString(),
  name: user.name || '',
  email: user.email,
  role: user.role,
});

// Login
const login = async (payload: TLogin) => {
  const user = await User.isUserActive(payload?.email);

  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  // Apple/Google-only accounts have no password.
  if (!user.password || !(await User.isPasswordMatched(payload.password, user.password))) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Password does not match');
  }

  if (!user.emailVerifiedAt) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Please verify your email before logging in',
    );
  }

  const jwtPayload = buildJwtPayload(user);

  const accessToken = createToken({
    payload: jwtPayload,
    access_secret: config.jwt_access_secret as string,
    expity_time: config.jwt_access_expires_in as string,
  });

  const refreshToken = createToken({
    payload: jwtPayload,
    access_secret: config.jwt_refresh_secret as string,
    expity_time: config.jwt_refresh_expires_in as string,
  });

  return {
    user,
    accessToken,
    refreshToken,
  };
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

  const consumed = await otpServices.consumeCode({
    codeId,
    userId,
    purpose: VERIFICATION_PURPOSE.PASSWORD_RESET,
  });

  if (!consumed) {
    throw new AppError(httpStatus.BAD_REQUEST, 'OTP not verified');
  }

  const hashedPassword = await bcrypt.hash(
    newPassword,
    Number(config.bcrypt_salt_rounds)
  );

  const result = await User.findOneAndUpdate(
    { _id: userId, status: 'active' },
    { password: hashedPassword },
    { new: true }
  );

  if (!result) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  return result;
};

// Change password
const changePassword = async ({
  userId,
  newPassword,
  oldPassword,
}: {
  userId: string;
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

  const hashedPassword = await bcrypt.hash(
    newPassword,
    Number(config.bcrypt_salt_rounds)
  );

  const result = await User.findByIdAndUpdate(
    userId,
    { password: hashedPassword },
    { new: true }
  );

  return result;
};

// Refresh token
const refreshToken = async (token: string) => {
  if (!token) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Token not found');
  }

  const decoded = verifyToken({
    token,
    access_secret: config.jwt_refresh_secret as string,
  });

  const activeUser = await User.isUserActive(decoded.email);

  if (!activeUser || !activeUser.emailVerifiedAt) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }

  const accessToken = createToken({
    payload: buildJwtPayload(activeUser),
    access_secret: config.jwt_access_secret as string,
    expity_time: config.jwt_access_expires_in as string,
  });

  return {
    accessToken,
  };
};

export const authServices = {
  login,
  forgotPasswordOtpMatch,
  changePassword,
  forgotPasswordByEmail,
  resetPassword,
  refreshToken,
};
