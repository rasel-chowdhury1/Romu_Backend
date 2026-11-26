import { Router } from 'express';
import validateRequest from '../../middleware/validateRequest';
import { limiter } from '../../utils/limiter';
import { adminAuthController } from './adminAuth.controller';
import { adminAuthValidation } from './adminAuth.validation';

// Mounted at /admin/auth. Refresh and logout read the httpOnly refresh
// cookie (scoped to this path), so they don't need an access token.
export const adminAuthRoutes = Router();

adminAuthRoutes
  .post(
    '/login',
    limiter.loginLimiter,
    validateRequest(adminAuthValidation.loginSchema),
    adminAuthController.login,
  )
  .post('/refresh', limiter.adminRefreshLimiter, adminAuthController.refresh)
  .post('/logout', adminAuthController.logout)
  .post(
    '/forgot-password',
    limiter.forgotPasswordLimiter,
    validateRequest(adminAuthValidation.forgotPasswordSchema),
    adminAuthController.forgotPassword,
  )
  .post(
    '/reset-password',
    limiter.verifyOtpLimiter,
    validateRequest(adminAuthValidation.resetPasswordSchema),
    adminAuthController.resetPassword,
  );
