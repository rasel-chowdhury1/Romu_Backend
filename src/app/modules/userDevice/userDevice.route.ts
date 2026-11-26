import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { userDeviceController } from './userDevice.controller';
import { userDeviceValidation } from './userDevice.validation';

// Mounted at /app/devices
export const userDeviceRoutes = Router();

userDeviceRoutes.patch(
  '/:deviceId',
  auth(),
  validateRequest(userDeviceValidation.updateDeviceSchema),
  userDeviceController.updateDevice,
);
