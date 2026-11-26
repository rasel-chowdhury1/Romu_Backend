import { Router } from 'express';
import { authControllers } from './auth.controller';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { authValidation } from './auth.validation';
import { authSessionValidation } from '../authSession/authSession.validation';
import { USER_ROLE } from '../user/user.constants';
import { limiter } from '../../utils/limiter';

export const authRoutes = Router();

authRoutes
  .post(
    '/login',
    limiter.loginLimiter,
    validateRequest(authValidation.loginZodValidationSchema),
    authControllers.login,
  )

  .post(
    '/social',
    limiter.loginLimiter,
    validateRequest(authValidation.socialSignInSchema),
    authControllers.socialSignIn,
  )

  .post(
    '/refresh',
    validateRequest(authSessionValidation.refreshSchema),
    authControllers.refreshToken,
  )

  .post(
    '/logout',
    auth(USER_ROLE.USER, USER_ROLE.ADMIN),
    authControllers.logout,
  )

  .post(
    '/forgot-password-otpByEmail',
    limiter.forgotPasswordLimiter,
    validateRequest(authValidation.forgetPasswordValidationSchemaByEmail),
    authControllers.forgotPassword,
  )

  .post(
    '/forgot-password-otpByNumber',
    limiter.forgotPasswordLimiter,
    validateRequest(authValidation.forgetPasswordValidationSchemaByNumber),
    authControllers.forgotPassword,
  )

  .patch(
    '/change-password',
    auth(USER_ROLE.USER, USER_ROLE.ADMIN),
    validateRequest(authValidation.changePasswordValidationSchema),
    authControllers.changePassword,
  )

  .patch(
    '/forgot-password-otp-match',
    limiter.verifyOtpLimiter,
    validateRequest(authValidation.otpMatchValidationSchema),
    authControllers.forgotPasswordOtpMatch,
  )
  .patch(
    '/forgot-password-reset',
    validateRequest(authValidation.resetPasswordValidationSchema),
    authControllers.resetPassword,
  );
