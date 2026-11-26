import httpStatus from 'http-status';
import sharp from 'sharp';
import AppError from '../../error/AppError';
import { User } from '../user/user.model';
import { Language } from '../user/user.constants';
import { TNotificationPreferences } from '../user/user.interface';
import { userService } from '../user/user.service';
import { authServices } from '../auth/auth.service';
import { authSessionService } from '../authSession/authSession.service';
import { otpServices } from '../otp/otp.service';
import { subscriptionService } from '../subscription/subscription.service';
import { VERIFICATION_PURPOSE } from '../verificationCode/verificationCode.constants';
import { effectiveCurrentStreak } from '../practiceSession/streak';
import { deleteMedia, MEDIA_FOLDERS, saveMedia, toPublicMediaUrl } from '../../storage';
import { detectImageType } from '../../utils/imageType';
import { otpSendEmail } from '../../utils/eamilNotifiacation';
import { AVATAR_MIN_PX, AVATAR_OUTPUT_PX } from './profile.constants';

const DUPLICATE_KEY = 11000;

const notFound = () => new AppError(httpStatus.NOT_FOUND, 'User not found');
const emailInUse = () => new AppError(httpStatus.CONFLICT, 'This email is already in use');

// Profile screen: identity, stats (with the streak read rule) and plan.
const getProfile = async (userId: string, now = new Date()) => {
  const user = await User.findById(userId)
    .select('name email avatarUrl createdAt stats timezone language')
    .lean();
  if (!user) throw notFound();

  return {
    name: user.name ?? '',
    email: user.email,
    avatarUrl: toPublicMediaUrl(user.avatarUrl),
    language: user.language,
    memberSince: user.createdAt,
    stats: {
      currentStreak: effectiveCurrentStreak(user.stats, user.timezone, now),
      bestStreak: user.stats?.bestStreak ?? 0,
      totalSessions: user.stats?.totalSessions ?? 0,
      totalMinutes: Math.round((user.stats?.totalSeconds ?? 0) / 60),
    },
    subscription: await subscriptionService.getActiveSummary(userId),
  };
};

// Edit profile: name only (goes through the user allow-list).
const updateProfile = async (userId: string, input: { name: string }) => {
  await userService.updateUser(userId, { name: input.name });
  return getProfile(userId);
};

// JPG/PNG by magic bytes, at least 200 px on each side, centre-cropped to a
// 400×400 JPEG. sharp drops EXIF/metadata unless asked to keep it; rotate()
// applies the EXIF orientation first so the photo isn't sideways.
const setAvatar = async (userId: string, file?: Buffer) => {
  if (!file?.length) throw new AppError(httpStatus.BAD_REQUEST, 'An avatar image is required');
  if (!detectImageType(file)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'The avatar must be a JPG or PNG image');
  }

  let width: number | undefined;
  let height: number | undefined;
  try {
    const meta = await sharp(file).metadata();
    // EXIF orientations 5–8 swap width and height.
    [width, height] = (meta.orientation ?? 1) >= 5 ? [meta.height, meta.width] : [meta.width, meta.height];
  } catch {
    throw new AppError(httpStatus.BAD_REQUEST, 'The avatar image could not be read');
  }
  if (!width || !height || Math.min(width, height) < AVATAR_MIN_PX) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      `The avatar must be at least ${AVATAR_MIN_PX}×${AVATAR_MIN_PX} pixels`,
    );
  }

  const processed = await sharp(file)
    .rotate()
    .resize(AVATAR_OUTPUT_PX, AVATAR_OUTPUT_PX, { fit: 'cover', position: 'centre' })
    .flatten({ background: '#ffffff' }) // PNG transparency → white
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();

  const previous = (await User.findById(userId).select('avatarUrl').lean())?.avatarUrl;
  const key = await saveMedia(MEDIA_FOLDERS.avatars, 'jpg', processed, 'image/jpeg');

  const updated = await User.updateOne({ _id: userId }, { avatarUrl: key });
  if (!updated.matchedCount) {
    await deleteMedia(key);
    throw notFound();
  }

  // Only after the new avatar is saved and referenced.
  if (previous && previous !== key) await deleteMedia(previous);

  return { avatarUrl: toPublicMediaUrl(key) };
};

// Email change step 1: the code goes to the NEW address (SCHEMA.md).
const requestEmailChange = async (userId: string, newEmail: string) => {
  const email = newEmail.toLowerCase().trim();
  const user = await User.findById(userId).select('email name').lean();
  if (!user) throw notFound();
  if (user.email === email) throw new AppError(httpStatus.BAD_REQUEST, 'This is already your email');
  if (await User.exists({ email, _id: { $ne: userId } })) throw emailInUse();

  const { code, expiresAt } = await otpServices.issueCode({
    userId,
    purpose: VERIFICATION_PURPOSE.EMAIL_CHANGE,
    targetEmail: email,
  });

  process.nextTick(async () => {
    await otpSendEmail({
      sentTo: email,
      subject: 'Confirm your new email address',
      name: user.name || '',
      otp: code,
      expiredAt: expiresAt.toISOString(),
    });
  });

  return { targetEmail: email, expiresAt };
};

// Email change step 2: check the code, re-check the clash, switch the email.
// emailVerifiedAt stays set: the new address was just proven.
const verifyEmailChange = async (userId: string, otp: string) => {
  const verified = await otpServices.verifyCode({
    userId,
    purpose: VERIFICATION_PURPOSE.EMAIL_CHANGE,
    code: otp,
  });
  const email = verified.targetEmail!;

  if (await User.exists({ email, _id: { $ne: userId } })) throw emailInUse();

  const consumed = await otpServices.consumeCode({
    codeId: verified._id,
    userId,
    purpose: VERIFICATION_PURPOSE.EMAIL_CHANGE,
  });
  if (!consumed) throw new AppError(httpStatus.BAD_REQUEST, 'Code already used');

  try {
    await User.updateOne({ _id: userId }, { email });
  } catch (err) {
    // Someone took the address between the check and the update.
    if ((err as { code?: number }).code === DUPLICATE_KEY) throw emailInUse();
    throw err;
  }

  return getProfile(userId);
};

// Change password: other devices are signed out (authServices), this one
// stays signed in with a fresh token pair. The app must store the new pair.
const changePassword = async (
  userId: string,
  sid: string,
  input: { oldPassword: string; newPassword: string },
) => {
  const user = await authServices.changePassword({ userId, sid, ...input });
  if (!user) throw notFound();
  return authSessionService.reissueSessionTokens(sid, user);
};

const setLanguage = async (userId: string, language: Language) => {
  const updated = await User.findByIdAndUpdate(userId, { language }, { new: true, runValidators: true })
    .select('language')
    .lean();
  if (!updated) throw notFound();
  return { language: updated.language };
};

const getNotificationPreferences = async (userId: string) => {
  const user = await User.findById(userId).select('notificationPreferences').lean();
  if (!user) throw notFound();
  return user.notificationPreferences;
};

// Partial update: only the fields sent change.
const updateNotificationPreferences = async (userId: string, input: Partial<TNotificationPreferences>) => {
  const set = Object.fromEntries(
    Object.entries(input).map(([field, value]) => [`notificationPreferences.${field}`, value]),
  );
  const user = await User.findByIdAndUpdate(userId, { $set: set }, { new: true, runValidators: true })
    .select('notificationPreferences')
    .lean();
  if (!user) throw notFound();
  return user.notificationPreferences;
};

export const profileService = {
  getProfile,
  updateProfile,
  setAvatar,
  requestEmailChange,
  verifyEmailChange,
  changePassword,
  setLanguage,
  getNotificationPreferences,
  updateNotificationPreferences,
};
