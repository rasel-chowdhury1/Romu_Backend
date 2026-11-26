import crypto from 'crypto';
import httpStatus from 'http-status';
import mongoose from 'mongoose';
import AppError from '../../error/AppError';
import config from '../../config';
import { logger } from '../../utils/logger';
import { adminPasswordResetEmail } from '../../utils/eamilNotifiacation';
import { Admin } from '../admin/admin.model';
import { adminSessionService } from '../adminSession/adminSession.service';
import { AdminPasswordReset } from './adminPasswordReset.model';
import {
  ADMIN_RESET_COOLDOWN_SECONDS,
  ADMIN_RESET_MAX_PER_WINDOW,
  ADMIN_RESET_TOKEN_LIFETIME_MS,
  ADMIN_RESET_WINDOW_MINUTES,
} from './adminPasswordReset.constants';

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export const resetLink = (token: string) =>
  `${config.studio_url!.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`;

// Too many links for this admin recently? Then quietly send nothing.
const isThrottled = async (adminId: mongoose.Types.ObjectId, now: number) => {
  const recent = await AdminPasswordReset.find({
    adminId,
    createdAt: { $gt: new Date(now - ADMIN_RESET_WINDOW_MINUTES * 60 * 1000) },
  })
    .select('createdAt')
    .sort({ createdAt: -1 })
    .lean();

  const last = recent[0]?.createdAt?.getTime();
  return (
    recent.length >= ADMIN_RESET_MAX_PER_WINDOW ||
    (last !== undefined && now - last < ADMIN_RESET_COOLDOWN_SECONDS * 1000)
  );
};

// Always resolves the same way, whether or not the email is an admin's, so
// the endpoint can't be used to find admin accounts. Returns the raw token
// only for tests (the controller never sends it).
const requestReset = async (email: string): Promise<{ token?: string }> => {
  if (!config.studio_url) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, 'Password reset is not configured');
  }

  const admin = await Admin.findOne({ email: email.toLowerCase().trim() });
  if (!admin || !admin.isActive) return {};

  const now = Date.now();
  if (await isThrottled(admin._id, now)) return {};

  // Only the newest link works.
  await AdminPasswordReset.updateMany({ adminId: admin._id, usedAt: null }, { usedAt: new Date(now) });

  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(now + ADMIN_RESET_TOKEN_LIFETIME_MS);
  await AdminPasswordReset.create({ adminId: admin._id, tokenHash: hashToken(token), expiresAt });

  // Fire and forget: the response doesn't wait for SMTP (and its timing
  // doesn't reveal whether an email was sent).
  process.nextTick(() => {
    adminPasswordResetEmail({ sentTo: admin.email, name: admin.name, link: resetLink(token), expiresAt }).catch(
      (err) => logger.error(`Admin reset email failed: ${(err as Error).message}`),
    );
  });

  return { token };
};

const invalidLink = () =>
  new AppError(httpStatus.BAD_REQUEST, 'This reset link is invalid or has expired. Request a new one.');

// Single use: the link is claimed atomically before the password changes.
// Every admin session is revoked, including other browsers.
const resetPassword = async (token: string, newPassword: string) => {
  const now = new Date();

  await mongoose.connection.transaction(async (session) => {
    const reset = await AdminPasswordReset.findOneAndUpdate(
      { tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: now } },
      { usedAt: now },
      { new: true, session },
    );
    if (!reset) throw invalidLink();

    const admin = await Admin.findById(reset.adminId).session(session);
    if (!admin || !admin.isActive) throw invalidLink();

    admin.password = newPassword; // hashed in pre('save')
    await admin.save({ session });
    await adminSessionService.revokeAllSessions(admin._id, { session });
  });
};

export const adminPasswordResetService = {
  requestReset,
  resetPassword,
};
