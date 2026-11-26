import httpStatus from 'http-status';
import AppError from '../../error/AppError';
import { Admin } from '../admin/admin.model';
import { toAdminJson } from '../adminAuth/adminAuth.service';
import { adminSessionService } from '../adminSession/adminSession.service';
import { SUBSCRIPTION_PLAN_CONFIG } from '../subscription/subscription.constants';

const loadAdmin = async (adminId: string, withPassword = false) => {
  const query = Admin.findById(adminId);
  const admin = await (withPassword ? query.select('+password') : query);
  if (!admin) throw new AppError(httpStatus.NOT_FOUND, 'Admin not found');
  return admin;
};

const getProfile = async (adminId: string) => toAdminJson(await loadAdmin(adminId));

// Name and/or email. The email is the sign-in identity, so changing it needs
// the current password.
const updateProfile = async (
  adminId: string,
  payload: { name?: string; email?: string; currentPassword?: string },
) => {
  const admin = await loadAdmin(adminId, true);

  if (payload.email && payload.email !== admin.email) {
    if (!payload.currentPassword) {
      throw new AppError(httpStatus.BAD_REQUEST, 'Enter your current password to change the email');
    }
    if (!(await Admin.isPasswordMatched(payload.currentPassword, admin.password))) {
      throw new AppError(httpStatus.BAD_REQUEST, 'Current password is incorrect');
    }
    if (await Admin.exists({ email: payload.email, _id: { $ne: admin._id } })) {
      throw new AppError(httpStatus.CONFLICT, 'This email is already used by another admin');
    }
    admin.email = payload.email;
  }
  if (payload.name !== undefined) admin.name = payload.name;

  await admin.save(); // a duplicate-key race still becomes 409
  return toAdminJson(admin);
};

// Keeps this browser signed in with a fresh token pair; signs out the rest.
const changePassword = async (
  adminId: string,
  sessionId: string,
  { currentPassword, newPassword }: { currentPassword: string; newPassword: string },
) => {
  const admin = await loadAdmin(adminId, true);

  if (!(await Admin.isPasswordMatched(currentPassword, admin.password))) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Current password is incorrect');
  }
  if (await Admin.isPasswordMatched(newPassword, admin.password)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'New password must be different from the current one');
  }

  admin.password = newPassword; // hashed in pre('save')
  await admin.save();
  await adminSessionService.revokeAllSessions(admin._id, { exceptSessionId: sessionId });
  return adminSessionService.reissueSessionTokens(sessionId, admin);
};

// Settings → Subscription plans (read-only; prices live in the stores).
const getPlans = () => {
  const { currency, trialDays, plans } = SUBSCRIPTION_PLAN_CONFIG;
  const monthly = plans.find((p) => p.plan === 'monthly')!.price;

  return {
    currency,
    trialDays,
    editable: false,
    plans: plans.map((p) =>
      p.period === 'year'
        ? {
            ...p,
            pricePerMonth: Math.round((p.price / 12) * 100) / 100,
            savePercent: Math.round((1 - p.price / (monthly * 12)) * 100),
          }
        : p,
    ),
  };
};

export const adminSettingsService = {
  getProfile,
  updateProfile,
  changePassword,
  getPlans,
};
