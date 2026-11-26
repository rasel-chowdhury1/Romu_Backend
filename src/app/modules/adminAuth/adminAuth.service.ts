import httpStatus from 'http-status';
import AppError from '../../error/AppError';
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
const DUMMY_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8DQGHPkU6Ff1Bd0NqvJYwGqYV4N6W2';

const invalidCredentials = () => new AppError(httpStatus.UNAUTHORIZED, 'Invalid email or password');

const login = async (
  payload: { email: string; password: string; keepSignedIn?: boolean },
  client: TAdminClient,
) => {
  const admin = await Admin.findOne({ email: payload.email.toLowerCase().trim() }).select('+password');

  const passwordOk = await Admin.isPasswordMatched(payload.password, admin?.password ?? DUMMY_HASH);
  if (!admin || !passwordOk) throw invalidCredentials();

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
