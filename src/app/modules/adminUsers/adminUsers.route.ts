import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { adminUsersController } from './adminUsers.controller';
import { adminUsersValidation } from './adminUsers.validation';

// Mounted at /admin/users (moved from /users/all and /users/update-status).
// Subscription columns, counts and CSV come with M3 / M6.
export const adminUsersRoutes = Router();

adminUsersRoutes
  .get('/', adminAuth(), validateRequest(adminUsersValidation.listSchema), adminUsersController.listUsers)
  .get('/:id', adminAuth(), validateRequest(adminUsersValidation.idSchema), adminUsersController.getUser)
  .delete('/:id', adminAuth(), validateRequest(adminUsersValidation.idSchema), adminUsersController.deleteUser)
  .patch(
    '/:id/status',
    adminAuth(),
    validateRequest(adminUsersValidation.updateStatusSchema),
    adminUsersController.updateStatus,
  );
