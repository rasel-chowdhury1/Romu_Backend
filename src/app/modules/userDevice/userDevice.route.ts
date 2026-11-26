import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { USER_ROLE } from '../user/user.constants';
import { userDeviceController } from './userDevice.controller';
import { userDeviceValidation } from './userDevice.validation';

// Mounted at /app/devices
export const userDeviceRoutes = Router();

userDeviceRoutes.patch(
  '/:deviceId',
  auth(USER_ROLE.USER),
  validateRequest(userDeviceValidation.updateDeviceSchema),
  userDeviceController.updateDevice,
);
