import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { adminSettingsController } from './adminSettings.controller';
import { adminSettingsValidation } from './adminSettings.validation';

// Mounted at /admin/settings (Studio Settings page).
export const adminSettingsRoutes = Router();

adminSettingsRoutes
  .get('/profile', adminAuth(), adminSettingsController.getProfile)
  .patch(
    '/profile',
    adminAuth(),
    validateRequest(adminSettingsValidation.updateProfileSchema),
    adminSettingsController.updateProfile,
  )
  .patch(
    '/password',
    adminAuth(),
    validateRequest(adminSettingsValidation.changePasswordSchema),
    adminSettingsController.changePassword,
  )
  .get('/plans', adminAuth(), adminSettingsController.getPlans);
