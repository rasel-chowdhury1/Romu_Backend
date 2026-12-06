import { Router } from "express";
import { userRoutes } from "../modules/user/user.route";
import { authRoutes } from "../modules/auth/auth.route";
import { otpRoutes } from "../modules/otp/otp.routes";
import { settingsRoutes } from "../modules/setting/setting.route";
import { ContactRoutes } from "../modules/contactUs/contactUs.route";
import { appContentRoutes } from "../modules/appContent/appContent.route";
import { practiceSessionRoutes } from "../modules/practiceSession/practiceSession.route";
import { favoriteRoutes } from "../modules/favorite/favorite.route";
import { notificationPreferenceRoutes, profileRoutes } from "../modules/profile/profile.route";
import { userDeviceRoutes } from "../modules/userDevice/userDevice.route";
import { helpRoutes } from "../modules/help/help.route";
import { billingRoutes } from "../modules/billing/billing.route";
import { webhookRoutes } from "../modules/storeNotification/storeNotification.route";
import { adminAuthRoutes } from "../modules/adminAuth/adminAuth.route";
import { adminSettingsRoutes } from "../modules/adminSettings/adminSettings.route";
import { adminUsersRoutes } from "../modules/adminUsers/adminUsers.route";
import { adminLegalRoutes } from "../modules/setting/setting.admin.route";
import { studioPracticeRoutes } from "../modules/studioPractice/studioPractice.route";
import { studioCategoryRoutes } from "../modules/studioCategory/studioCategory.route";
import { adminOverviewRoutes } from "../modules/adminOverview/adminOverview.route";
import { adminAuditLogRoutes } from "../modules/adminAuditLog/adminAuditLog.route";
import { adminEarningsRoutes } from "../modules/adminEarnings/adminEarnings.route";
import { adminPaymentsRoutes } from "../modules/adminPayments/adminPayments.route";

const router = Router();

const moduleRoutes = [
  {
    path: '/users',
    route: userRoutes,
  },
  {
    path: '/auth',
    route: authRoutes,
  },
  {
    path: "/otp",
    route: otpRoutes
  },
  {
    path: "/settings",
    route: settingsRoutes
  },
  {
    path: "/contactUs",
    route: ContactRoutes
  },
  {
    path: "/app",
    route: appContentRoutes
  },
  {
    path: "/app/sessions",
    route: practiceSessionRoutes
  },
  {
    path: "/app/favorites",
    route: favoriteRoutes
  },
  {
    path: "/app/profile",
    route: profileRoutes
  },
  {
    path: "/app/notifications",
    route: notificationPreferenceRoutes
  },
  {
    path: "/app/devices",
    route: userDeviceRoutes
  },
  {
    path: "/app/billing",
    route: billingRoutes
  },
  {
    // Apple / Google server notifications (signature-verified, no user auth)
    path: "/webhooks",
    route: webhookRoutes
  },
  {
    // /app/help, /app/legal/:type (public)
    path: "/app",
    route: helpRoutes
  },

  // Content Studio (admin): adminAuth(), separate from app users
  {
    path: "/admin/auth",
    route: adminAuthRoutes
  },
  {
    path: "/admin/settings",
    route: adminSettingsRoutes
  },
  {
    path: "/admin/users",
    route: adminUsersRoutes
  },
  {
    path: "/admin/legal",
    route: adminLegalRoutes
  },
  {
    path: "/admin/practices",
    route: studioPracticeRoutes
  },
  {
    path: "/admin/categories",
    route: studioCategoryRoutes
  },
  {
    path: "/admin/overview",
    route: adminOverviewRoutes
  },
  {
    path: "/admin/audit-logs",
    route: adminAuditLogRoutes
  },
  {
    path: "/admin/earnings",
    route: adminEarningsRoutes
  },
  {
    path: "/admin/payments",
    route: adminPaymentsRoutes
  },

];

moduleRoutes.forEach((route) => router.use(route.path, route.route));

export default router;
