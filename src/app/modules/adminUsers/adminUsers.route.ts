import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { limiter } from '../../utils/limiter';
import { ADMIN_ROLE } from '../admin/admin.constants';
import { adminUsersController } from './adminUsers.controller';
import { adminUsersValidation } from './adminUsers.validation';

// Mounted at /admin/users (moved from /users/all and /users/update-status).
// `/counts` and `/export.csv` must stay before `/:id`.
// The export holds every matching user's email: owner only (2026-12-06).
export const adminUsersRoutes = Router();

adminUsersRoutes
  .get('/', adminAuth(), validateRequest(adminUsersValidation.listSchema), adminUsersController.listUsers)
  .get('/counts', adminAuth(), validateRequest(adminUsersValidation.countsSchema), adminUsersController.countUsers)
  .get(
    '/export.csv',
    limiter.exportLimiter,
    adminAuth(ADMIN_ROLE.OWNER),
    validateRequest(adminUsersValidation.exportSchema),
    adminUsersController.exportUsers,
  )
  .get('/:id', adminAuth(), validateRequest(adminUsersValidation.idSchema), adminUsersController.getUser)
  .delete('/:id', adminAuth(), validateRequest(adminUsersValidation.idSchema), adminUsersController.deleteUser)
  .patch(
    '/:id/status',
    adminAuth(),
    validateRequest(adminUsersValidation.updateStatusSchema),
    adminUsersController.updateStatus,
  );
