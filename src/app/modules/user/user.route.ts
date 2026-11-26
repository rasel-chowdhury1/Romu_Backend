import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { verifyOtpValidations } from '../otp/otp.validation';
import { userController } from './user.controller';
import { userValidation } from './user.validation';
import { limiter } from '../../utils/limiter';

export const userRoutes = Router();

userRoutes
  .post(
    '/create',
    limiter.createUserLimiter,
    validateRequest(userValidation?.userValidationSchema),
    userController.createUser,
  )

  .post(
    '/create-user-verify-otp',
    limiter.verifyOtpLimiter,
    validateRequest(verifyOtpValidations.verifySignupOtpZodSchema),
    userController.userCreateVarification,
  )

  // JSON fields only; the avatar has its own endpoint (POST /app/profile/avatar).
  .patch(
    "/update-my-profile",
    auth(),
    userController.updateMyProfile
  )

  .get(
    '/my-profile',
    auth(),
    userController.getMyProfile,
  )

  .patch(
    '/me/onboarding',
    auth(),
    validateRequest(userValidation.onboardingGoalSchema),
    userController.setOnboardingGoal,
  )

  .delete(
    '/me',
    auth(),
    validateRequest(userValidation.deleteAccountSchema),
    userController.deleteMyAccount,
  )

// Admin endpoints (users list, block/unblock) moved to /admin/users.
