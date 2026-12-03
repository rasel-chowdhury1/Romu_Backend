import crypto from 'crypto';
import httpStatus from 'http-status';
import AppError from '../../error/AppError';
import { hashSecret, upgradePasswordHash } from '../../utils/passwordHash';
import { Admin } from '../admin/admin.model';
import { TAdmin } from '../admin/admin.interface';
import { adminSessionService, TAdminClient } from '../adminSession/adminSession.service';
import { cityForIp, normalizeIp } from '../../utils/geoip';

// What the Studio shows in the sidebar and on Settings.
export const toAdminJson = (admin: TAdmin) => ({
  id: admin._id.toString(),
  name: admin.name,
  email: admin.email,
  role: admin.role,
  lastLoginAt: admin.lastLoginAt ?? null,
  lastLoginCity: admin.lastLoginCity ?? null,
});

// Compared against when the email is unknown, so both failures take as long.
// Made at the configured cost (once per process) so its timing matches real hashes.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashSecret(crypto.randomBytes(16).toString('hex')));

const invalidCredentials = () => new AppError(httpStatus.UNAUTHORIZED, 'Invalid email or password');

const login = async (
  payload: { email: string; password: string; keepSignedIn?: boolean },
  client: TAdminClient,
) => {
  const admin = await Admin.findOne({ email: payload.email.toLowerCase().trim() }).select('+password');

  const passwordOk = await Admin.isPasswordMatched(payload.password, admin?.password ?? (await getDummyHash()));
  if (!admin || !passwordOk) throw invalidCredentials();

  // Verified: move an old-cost hash to BCRYPT_SALT_ROUNDS (same password).
  // Before the session is created, so it completes even if the client
  // (e.g. the dashboard proxy) has already given up waiting.
  await upgradePasswordHash(admin, payload.password, `admin ${admin._id}`);

  // Only revealed to someone who knows the password.
  if (!admin.isActive) {
    throw new AppError(httpStatus.FORBIDDEN, 'This admin account has been deactivated');
  }

  const ip = normalizeIp(client.ip);
  const keepSignedIn = Boolean(payload.keepSignedIn);
  const tokens = await adminSessionService.createSession(admin, keepSignedIn, { ...client, ip });

  admin.lastLoginAt = new Date();
  admin.lastLoginIp = ip;
  admin.lastLoginCity = cityForIp(ip);
  await Admin.updateOne(
    { _id: admin._id },
    { lastLoginAt: admin.lastLoginAt, lastLoginIp: admin.lastLoginIp, lastLoginCity: admin.lastLoginCity },
  );

  return { ...tokens, admin: toAdminJson(admin) };
};

const refresh = async (refreshToken?: string) => {
  const { admin, ...tokens } = await adminSessionService.refreshSession(refreshToken);
  return { ...tokens, admin: toAdminJson(admin) };
};

const logout = (refreshToken?: string) => adminSessionService.revokeByRefreshToken(refreshToken);

export const adminAuthService = {
  login,
  refresh,
  logout,
};
