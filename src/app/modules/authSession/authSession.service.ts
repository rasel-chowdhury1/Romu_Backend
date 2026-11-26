import crypto from 'crypto';
import httpStatus from 'http-status';
import { ClientSession, Types } from 'mongoose';
import AppError from '../../error/AppError';
import config from '../../config';
import { createToken } from '../../utils/tokenManage';
import { User } from '../user/user.model';
import { TUser } from '../user/user.interface';
import { USER_STATUS } from '../user/user.constants';
import { UserDevice } from '../userDevice/userDevice.model';
import { userDeviceService } from '../userDevice/userDevice.service';
import { AuthSession } from './authSession.model';
import { TClientContext, TSessionTokens } from './authSession.interface';
import {
  DEFAULT_ACCESS_TOKEN_EXPIRY,
  MAX_PREVIOUS_REFRESH_HASHES,
  REFRESH_REUSE_GRACE_SECONDS,
  REFRESH_TOKEN_DAYS,
  REMEMBER_ME_REFRESH_TOKEN_DAYS,
} from './authSession.constants';

type Id = Types.ObjectId | string;

const DAY_MS = 24 * 60 * 60 * 1000;

// Opaque, high-entropy token; a fast hash is enough to store it safely.
const generateRefreshToken = () => crypto.randomBytes(48).toString('base64url');
export const hashRefreshToken = (token: string) =>
  crypto.createHash('sha256').update(token).digest('hex');

const refreshExpiry = (rememberMe: boolean) =>
  new Date(
    Date.now() + (rememberMe ? REMEMBER_ME_REFRESH_TOKEN_DAYS : REFRESH_TOKEN_DAYS) * DAY_MS,
  );

const issueAccessToken = (user: Pick<TUser, '_id' | 'name' | 'email' | 'role'>, sessionId: Id) =>
  createToken({
    payload: {
      userId: user._id.toString(),
      name: user.name || '',
      email: user.email,
      role: user.role,
      sid: sessionId.toString(),
    },
    access_secret: config.jwt_access_secret as string,
    expity_time: config.jwt_access_expires_in || DEFAULT_ACCESS_TOKEN_EXPIRY,
  });

const touchUser = (userId: Id, timezone?: string) =>
  User.updateOne(
    { _id: userId },
    { lastActiveAt: new Date(), ...(timezone && { timezone }) },
  );

// Login, signup verify and social sign-in all end here.
const createSession = async (
  user: Pick<TUser, '_id' | 'name' | 'email' | 'role'>,
  context: TClientContext = {},
): Promise<TSessionTokens> => {
  const device = context.device
    ? await userDeviceService.upsertDevice(user._id, context.device)
    : null;

  const refreshToken = generateRefreshToken();
  const rememberMe = Boolean(context.rememberMe);

  const session = await AuthSession.create({
    userId: user._id,
    deviceId: device?._id ?? null,
    refreshTokenHash: hashRefreshToken(refreshToken),
    rememberMe,
    expiresAt: refreshExpiry(rememberMe),
    lastUsedAt: new Date(),
  });

  await touchUser(user._id, context.timezone);

  return {
    accessToken: issueAccessToken(user, session._id),
    refreshToken,
    sessionId: session._id.toString(),
    deviceId: device?._id.toString() ?? null,
  };
};

const revokeAllSessions = async (
  userId: Id,
  { exceptSessionId, session }: { exceptSessionId?: Id; session?: ClientSession } = {},
) =>
  AuthSession.updateMany(
    {
      userId,
      revokedAt: null,
      ...(exceptSessionId && { _id: { $ne: exceptSessionId } }),
    },
    { revokedAt: new Date() },
    { session },
  );

// Rotation: each refresh token works once. The session keeps its id, so
// access tokens issued earlier stay valid until they expire.
const refreshSession = async (refreshToken: string, timezone?: string) => {
  if (!refreshToken) {
    throw new AppError(httpStatus.UNAUTHORIZED, 'Refresh token is missing');
  }

  const hash = hashRefreshToken(refreshToken);
  const now = Date.now();
  const session = await AuthSession.findOne({ refreshTokenHash: hash });

  if (!session) {
    const rotatedFrom = await AuthSession.findOne({ previousRefreshTokenHashes: hash });

    if (rotatedFrom) {
      const sinceRotation = now - rotatedFrom.lastUsedAt.getTime();
      if (sinceRotation > REFRESH_REUSE_GRACE_SECONDS * 1000) {
        // A token that was already exchanged is being replayed: assume theft.
        await revokeAllSessions(rotatedFrom.userId);
      }
      throw new AppError(httpStatus.UNAUTHORIZED, 'Refresh token has already been used');
    }

    throw new AppError(httpStatus.UNAUTHORIZED, 'Invalid refresh token');
  }

  if (session.revokedAt || session.expiresAt.getTime() <= now) {
    throw new AppError(httpStatus.UNAUTHORIZED, 'Session expired. Please log in again.');
  }

  const user = await User.findById(session.userId);

  if (!user || !user.emailVerifiedAt) {
    await AuthSession.updateOne({ _id: session._id }, { revokedAt: new Date() });
    throw new AppError(httpStatus.UNAUTHORIZED, 'Session expired. Please log in again.');
  }
  if (user.status === USER_STATUS.BLOCKED) {
    throw new AppError(httpStatus.FORBIDDEN, 'This account is blocked');
  }

  const nextToken = generateRefreshToken();
  const rotated = await AuthSession.findOneAndUpdate(
    { _id: session._id, refreshTokenHash: hash, revokedAt: null },
    {
      $set: {
        refreshTokenHash: hashRefreshToken(nextToken),
        lastUsedAt: new Date(),
        expiresAt: refreshExpiry(session.rememberMe),
      },
      $push: {
        previousRefreshTokenHashes: { $each: [hash], $slice: -MAX_PREVIOUS_REFRESH_HASHES },
      },
    },
    { new: true },
  );

  // Lost a race with a parallel refresh using the same token.
  if (!rotated) {
    throw new AppError(httpStatus.UNAUTHORIZED, 'Refresh token has already been used');
  }

  await touchUser(user._id, timezone);
  if (session.deviceId) {
    await UserDevice.updateOne({ _id: session.deviceId }, { lastSeenAt: new Date() });
  }

  return {
    accessToken: issueAccessToken(user, session._id),
    refreshToken: nextToken,
  };
};

// New pair for an existing session (e.g. after a password change). Same
// rotation as refresh: the previous refresh token counts as rotated out.
const reissueSessionTokens = async (
  sessionId: Id,
  user: Pick<TUser, '_id' | 'name' | 'email' | 'role'>,
) => {
  const session = await AuthSession.findOne({ _id: sessionId, userId: user._id, revokedAt: null });
  if (!session) {
    throw new AppError(httpStatus.UNAUTHORIZED, 'Session expired. Please log in again.');
  }

  const nextToken = generateRefreshToken();
  await AuthSession.updateOne(
    { _id: session._id, refreshTokenHash: session.refreshTokenHash },
    {
      $set: {
        refreshTokenHash: hashRefreshToken(nextToken),
        lastUsedAt: new Date(),
        expiresAt: refreshExpiry(session.rememberMe),
      },
      $push: {
        previousRefreshTokenHashes: {
          $each: [session.refreshTokenHash],
          $slice: -MAX_PREVIOUS_REFRESH_HASHES,
        },
      },
    },
  );

  return { accessToken: issueAccessToken(user, session._id), refreshToken: nextToken };
};

// Logout: revoke this session and stop pushes to its device.
const revokeSession = async (sessionId: Id, userId: Id) => {
  const session = await AuthSession.findOneAndUpdate(
    { _id: sessionId, userId, revokedAt: null },
    { revokedAt: new Date() },
  );
  if (session?.deviceId) {
    await userDeviceService.clearPushToken(session.deviceId);
  }
};

// Used by auth(): the access token's session must still be live.
const isSessionActive = async (sessionId: Id, userId: Id) => {
  if (!Types.ObjectId.isValid(sessionId)) return false;
  const session = await AuthSession.findById(sessionId)
    .select('userId revokedAt expiresAt')
    .lean();
  return Boolean(
    session &&
      session.userId.toString() === userId.toString() &&
      !session.revokedAt &&
      session.expiresAt.getTime() > Date.now(),
  );
};

export const authSessionService = {
  createSession,
  refreshSession,
  reissueSessionTokens,
  revokeSession,
  revokeAllSessions,
  isSessionActive,
};
