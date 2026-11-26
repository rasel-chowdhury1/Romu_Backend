import crypto from 'crypto';
import httpStatus from 'http-status';
import { ClientSession, Types } from 'mongoose';
import AppError from '../../error/AppError';
import config from '../../config';
import { createToken } from '../../utils/tokenManage';
import { Admin } from '../admin/admin.model';
import { TAdmin } from '../admin/admin.interface';
import { AdminSession } from './adminSession.model';
import {
  ADMIN_ACCESS_TOKEN_EXPIRY,
  ADMIN_TOKEN_KIND,
  MAX_PREVIOUS_REFRESH_HASHES,
  REFRESH_REUSE_GRACE_SECONDS,
} from './adminSession.constants';

type Id = Types.ObjectId | string;
type TokenAdmin = Pick<TAdmin, '_id' | 'role'>;

export interface TAdminClient {
  ip?: string | null;
  userAgent?: string;
}

const HOUR_MS = 60 * 60 * 1000;

const generateRefreshToken = () => crypto.randomBytes(48).toString('base64url');
const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

// "Keep me signed in" = a much longer (sliding) session.
export const adminSessionLifetimeMs = (keepSignedIn: boolean) =>
  keepSignedIn
    ? config.admin_keep_signed_in_days * 24 * HOUR_MS
    : config.admin_session_hours * HOUR_MS;

const sessionExpiry = (keepSignedIn: boolean) =>
  new Date(Date.now() + adminSessionLifetimeMs(keepSignedIn));

const adminSecret = () => {
  if (!config.jwt_admin_access_secret) {
    throw new AppError(httpStatus.INTERNAL_SERVER_ERROR, 'JWT_ADMIN_ACCESS_SECRET is not configured');
  }
  return config.jwt_admin_access_secret;
};

// `kind: 'admin'` + a separate secret: app auth() can't accept these, and
// adminAuth() can't accept app tokens.
const issueAccessToken = (admin: TokenAdmin, sessionId: Id) =>
  createToken({
    payload: {
      kind: ADMIN_TOKEN_KIND,
      adminId: admin._id.toString(),
      role: admin.role,
      sid: sessionId.toString(),
    },
    access_secret: adminSecret(),
    expity_time: ADMIN_ACCESS_TOKEN_EXPIRY,
  });

const createSession = async (admin: TokenAdmin, keepSignedIn: boolean, client: TAdminClient = {}) => {
  const refreshToken = generateRefreshToken();
  const session = await AdminSession.create({
    adminId: admin._id,
    refreshTokenHash: hashToken(refreshToken),
    keepSignedIn,
    ip: client.ip ?? undefined,
    userAgent: client.userAgent?.slice(0, 500),
    expiresAt: sessionExpiry(keepSignedIn),
    lastUsedAt: new Date(),
  });

  return {
    accessToken: issueAccessToken(admin, session._id),
    refreshToken,
    keepSignedIn,
    sessionId: session._id.toString(),
  };
};

const revokeAllSessions = (
  adminId: Id,
  { exceptSessionId, session }: { exceptSessionId?: Id; session?: ClientSession } = {},
) =>
  AdminSession.updateMany(
    { adminId, revokedAt: null, ...(exceptSessionId && { _id: { $ne: exceptSessionId } }) },
    { revokedAt: new Date() },
    { session },
  );

const unauthorized = (message = 'Session expired. Please sign in again.') =>
  new AppError(httpStatus.UNAUTHORIZED, message);

// Rotation with reuse detection, as for app sessions (authSession.service).
const refreshSession = async (refreshToken?: string) => {
  if (!refreshToken) throw unauthorized('Not signed in');

  const hash = hashToken(refreshToken);
  const now = Date.now();
  const session = await AdminSession.findOne({ refreshTokenHash: hash });

  if (!session) {
    const rotatedFrom = await AdminSession.findOne({ previousRefreshTokenHashes: hash });
    if (rotatedFrom) {
      if (now - rotatedFrom.lastUsedAt.getTime() > REFRESH_REUSE_GRACE_SECONDS * 1000) {
        // An exchanged token replayed: assume theft, sign the admin out everywhere.
        await revokeAllSessions(rotatedFrom.adminId);
      }
      throw unauthorized('Refresh token has already been used');
    }
    throw unauthorized('Invalid refresh token');
  }

  if (session.revokedAt || session.expiresAt.getTime() <= now) throw unauthorized();

  const admin = await Admin.findById(session.adminId);
  if (!admin || !admin.isActive) {
    await AdminSession.updateOne({ _id: session._id }, { revokedAt: new Date() });
    throw unauthorized();
  }

  const nextToken = generateRefreshToken();
  const rotated = await AdminSession.findOneAndUpdate(
    { _id: session._id, refreshTokenHash: hash, revokedAt: null },
    {
      $set: {
        refreshTokenHash: hashToken(nextToken),
        lastUsedAt: new Date(),
        expiresAt: sessionExpiry(session.keepSignedIn),
      },
      $push: { previousRefreshTokenHashes: { $each: [hash], $slice: -MAX_PREVIOUS_REFRESH_HASHES } },
    },
    { new: true },
  );
  if (!rotated) throw unauthorized('Refresh token has already been used');

  return {
    admin,
    accessToken: issueAccessToken(admin, session._id),
    refreshToken: nextToken,
    keepSignedIn: session.keepSignedIn,
  };
};

// New pair for the current session (after a password change).
const reissueSessionTokens = async (sessionId: Id, admin: TokenAdmin) => {
  const session = await AdminSession.findOne({ _id: sessionId, adminId: admin._id, revokedAt: null });
  if (!session) throw unauthorized();

  const nextToken = generateRefreshToken();
  await AdminSession.updateOne(
    { _id: session._id },
    {
      $set: {
        refreshTokenHash: hashToken(nextToken),
        lastUsedAt: new Date(),
        expiresAt: sessionExpiry(session.keepSignedIn),
      },
      $push: {
        previousRefreshTokenHashes: {
          $each: [session.refreshTokenHash],
          $slice: -MAX_PREVIOUS_REFRESH_HASHES,
        },
      },
    },
  );

  return {
    accessToken: issueAccessToken(admin, session._id),
    refreshToken: nextToken,
    keepSignedIn: session.keepSignedIn,
  };
};

// Logout by refresh cookie: works even after the access token expired.
const revokeByRefreshToken = async (refreshToken?: string) => {
  if (!refreshToken) return;
  await AdminSession.updateOne(
    { refreshTokenHash: hashToken(refreshToken), revokedAt: null },
    { revokedAt: new Date() },
  );
};

const revokeSession = (sessionId: Id, adminId: Id) =>
  AdminSession.updateOne({ _id: sessionId, adminId, revokedAt: null }, { revokedAt: new Date() });

// Used by adminAuth(): the access token's session must still be live.
const isSessionActive = async (sessionId: Id, adminId: Id) => {
  if (!Types.ObjectId.isValid(sessionId)) return false;
  const session = await AdminSession.findById(sessionId).select('adminId revokedAt expiresAt').lean();
  return Boolean(
    session &&
      session.adminId.toString() === adminId.toString() &&
      !session.revokedAt &&
      session.expiresAt.getTime() > Date.now(),
  );
};

export const adminSessionService = {
  createSession,
  refreshSession,
  reissueSessionTokens,
  revokeByRefreshToken,
  revokeSession,
  revokeAllSessions,
  isSessionActive,
};
