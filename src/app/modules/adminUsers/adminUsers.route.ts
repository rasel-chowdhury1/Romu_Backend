import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { adminUsersController } from './adminUsers.controller';
import { adminUsersValidation } from './adminUsers.validation';

// Mounted at /admin/users (moved from /users/all and /users/update-status).
// CSV export comes with M6. `/counts` must stay before `/:id`.
export const adminUsersRoutes = Router();

adminUsersRoutes
  .get('/', adminAuth(), validateRequest(adminUsersValidation.listSchema), adminUsersController.listUsers)
  .get('/counts', adminAuth(), validateRequest(adminUsersValidation.countsSchema), adminUsersController.countUsers)
  .get('/:id', adminAuth(), validateRequest(adminUsersValidation.idSchema), adminUsersController.getUser)
  .delete('/:id', adminAuth(), validateRequest(adminUsersValidation.idSchema), adminUsersController.deleteUser)
  .patch(
    '/:id/status',
    adminAuth(),
    validateRequest(adminUsersValidation.updateStatusSchema),
    adminUsersController.updateStatus,
  );
