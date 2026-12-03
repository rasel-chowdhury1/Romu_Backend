import bcrypt from 'bcrypt';
import httpStatus from 'http-status';
import { Types } from 'mongoose';
import AppError from '../../error/AppError';
import config from '../../config';
import { generateOtp } from '../../utils/otpGenerator';
import { hashSecret } from '../../utils/passwordHash';
import { otpSendEmail } from '../../utils/eamilNotifiacation';
import { TOKEN_PURPOSE, verifyToken } from '../../utils/tokenManage';
import { User } from '../user/user.model';
import { VerificationCode } from '../verificationCode/verificationCode.model';
import {
  MAX_VERIFICATION_ATTEMPTS,
  RESEND_COOLDOWN_SECONDS,
  VERIFICATION_PURPOSE,
  VerificationPurpose,
} from '../verificationCode/verificationCode.constants';

const codeLifetimeMinutes = () => parseInt(config.otp_expire_time as string) || 10;

type UserRef = Types.ObjectId | string;

// Creates a new code for user + purpose and returns the plain code (to email).
// Only the latest code per purpose is ever accepted.
const issueCode = async ({
  userId,
  purpose,
  targetEmail,
}: {
  userId: UserRef;
  purpose: VerificationPurpose;
  targetEmail?: string;
}) => {
  const latest = await VerificationCode.findOne({ userId, purpose }).sort({ sentAt: -1 });

  if (latest && Date.now() - latest.sentAt.getTime() < RESEND_COOLDOWN_SECONDS * 1000) {
    throw new AppError(
      httpStatus.TOO_MANY_REQUESTS,
      `Please wait ${RESEND_COOLDOWN_SECONDS} seconds before requesting a new code`,
    );
  }

  const code = generateOtp();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + codeLifetimeMinutes() * 60 * 1000);

  await VerificationCode.create({
    userId,
    purpose,
    targetEmail,
    codeHash: await hashSecret(code),
    sentAt: now,
    expiresAt,
  });

  return { code, expiresAt };
};

// Checks `code` against the latest unconsumed, unexpired code. Every check
// (right or wrong) uses up one of MAX_VERIFICATION_ATTEMPTS. Doesn't consume.
const verifyCode = async ({
  userId,
  purpose,
  code,
}: {
  userId: UserRef;
  purpose: VerificationPurpose;
  code: string;
}) => {
  const latest = await VerificationCode.findOne({ userId, purpose }).sort({ sentAt: -1 });

  if (!latest || latest.consumedAt || latest.expiresAt.getTime() <= Date.now()) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Code expired. Please request a new one.');
  }

  // Reserve an attempt atomically so parallel guesses can't exceed the limit.
  const reserved = await VerificationCode.findOneAndUpdate(
    { _id: latest._id, consumedAt: null, attempts: { $lt: MAX_VERIFICATION_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { new: true },
  );

  if (!reserved) {
    throw new AppError(
      httpStatus.TOO_MANY_REQUESTS,
      'Too many attempts. Please request a new code.',
    );
  }

  if (!(await bcrypt.compare(String(code), reserved.codeHash))) {
    throw new AppError(httpStatus.BAD_REQUEST, 'OTP did not match');
  }

  return reserved;
};

// Marks a code used. Returns false if it was already used (single use).
const consumeCode = async ({
  codeId,
  userId,
  purpose,
}: {
  codeId: UserRef;
  userId: UserRef;
  purpose: VerificationPurpose;
}) => {
  const result = await VerificationCode.updateOne(
    { _id: codeId, userId, purpose, consumedAt: null },
    { consumedAt: new Date() },
  );
  return result.modifiedCount === 1;
};

// Resend for the signup and password-reset flows; the purpose comes from the
// step token, not the request body.
const resendCode = async ({ token }: { token: string }) => {
  const decoded = verifyToken({
    token,
    access_secret: config.jwt_access_secret as string,
  });

  const purposeByToken: Record<string, VerificationPurpose> = {
    [TOKEN_PURPOSE.SIGNUP]: VERIFICATION_PURPOSE.EMAIL_VERIFY,
    [TOKEN_PURPOSE.RESET_OTP]: VERIFICATION_PURPOSE.PASSWORD_RESET,
  };
  const purpose = purposeByToken[decoded.purpose];

  if (!purpose || !decoded.userId) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Token data is not valid');
  }

  const user = await User.findById(decoded.userId);
  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }
  if (purpose === VERIFICATION_PURPOSE.EMAIL_VERIFY && user.emailVerifiedAt) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Email is already verified');
  }

  const { code, expiresAt } = await issueCode({ userId: user._id, purpose });

  process.nextTick(async () => {
    await otpSendEmail({
      sentTo: user.email,
      subject: 'Your new verification code',
      name: user.name || '',
      otp: code,
      expiredAt: expiresAt.toISOString(),
    });
  });
};

export const otpServices = {
  issueCode,
  verifyCode,
  consumeCode,
  resendCode,
};
