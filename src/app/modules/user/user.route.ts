import { Router } from 'express';
import auth from '../../middleware/auth';
import fileUpload from '../../middleware/fileUpload';
import parseData from '../../middleware/parseData';
import validateRequest from '../../middleware/validateRequest';
import { verifyOtpValidations } from '../otp/otp.validation';
import { userController } from './user.controller';
import { userValidation } from './user.validation';
import { USER_ROLE } from './user.constants';
import { limiter } from '../../utils/limiter';
const upload = fileUpload('./public/uploads/profile');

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

  .patch(
    "/update-my-profile",
    auth(USER_ROLE.USER, USER_ROLE.ADMIN),
    upload.single('image'),
    parseData(),
    userController.updateMyProfile
  )

  .patch(
    "/update-status/:userId",
    auth(USER_ROLE.ADMIN),
    validateRequest(userValidation.updateUserStatusSchema),
    userController.updateUserStatus
  )

  .get(
    '/my-profile',
    auth(USER_ROLE.USER, USER_ROLE.ADMIN),
    userController.getMyProfile,
  )

  .patch(
    '/me/onboarding',
    auth(USER_ROLE.USER),
    validateRequest(userValidation.onboardingGoalSchema),
    userController.setOnboardingGoal,
  )

  .delete(
    '/me',
    auth(USER_ROLE.USER),
    validateRequest(userValidation.deleteAccountSchema),
    userController.deleteMyAccount,
  )

  .get(
    "/all",
    auth(USER_ROLE.ADMIN),
    userController.getAllUsers
  )
