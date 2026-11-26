import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import memoryUpload from '../../middleware/memoryUpload';
import { limiter } from '../../utils/limiter';
import { USER_ROLE } from '../user/user.constants';
import { profileController } from './profile.controller';
import { profileValidation } from './profile.validation';
import { AVATAR_FIELD, AVATAR_MAX_UPLOAD_BYTES } from './profile.constants';

const appUser = auth(USER_ROLE.USER);

// Mounted at /app/profile
export const profileRoutes = Router();

profileRoutes
  .get('/', appUser, profileController.getProfile)

  .patch(
    '/',
    appUser,
    validateRequest(profileValidation.updateProfileSchema),
    profileController.updateProfile,
  )

  // multipart/form-data, file field "avatar"
  .post(
    '/avatar',
    appUser,
    memoryUpload(AVATAR_FIELD, AVATAR_MAX_UPLOAD_BYTES),
    profileController.setAvatar,
  )

  .post(
    '/email',
    appUser,
    limiter.createUserLimiter, // sends an OTP email
    validateRequest(profileValidation.emailChangeSchema),
    profileController.requestEmailChange,
  )

  .post(
    '/email/verify',
    appUser,
    limiter.verifyOtpLimiter,
    validateRequest(profileValidation.emailVerifySchema),
    profileController.verifyEmailChange,
  )

  .patch(
    '/password',
    appUser,
    validateRequest(profileValidation.changePasswordSchema),
    profileController.changePassword,
  )

  .patch(
    '/language',
    appUser,
    validateRequest(profileValidation.languageUpdateSchema),
    profileController.setLanguage,
  );

// Mounted at /app/notifications
export const notificationPreferenceRoutes = Router();

notificationPreferenceRoutes
  .get('/preferences', appUser, profileController.getNotificationPreferences)

  .patch(
    '/preferences',
    appUser,
    validateRequest(profileValidation.notificationPreferencesSchema),
    profileController.updateNotificationPreferences,
  );
