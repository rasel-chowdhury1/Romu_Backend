import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { adminUsersController } from './adminUsers.controller';
import { adminUsersValidation } from './adminUsers.validation';

// Mounted at /admin/users (moved from /users/all and /users/update-status).
// The full Users page (plans, stats, CSV) is a later phase.
export const adminUsersRoutes = Router();

adminUsersRoutes
  .get('/', adminAuth(), validateRequest(adminUsersValidation.listSchema), adminUsersController.listUsers)
  .patch(
    '/:id/status',
    adminAuth(),
    validateRequest(adminUsersValidation.updateStatusSchema),
    adminUsersController.updateStatus,
  );
