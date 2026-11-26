import { Router } from 'express';
import { z } from 'zod';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { objectIdSchema } from '../../utils/objectId';
import { USER_STATUS } from '../user/user.constants';
import { adminUsersController } from './adminUsers.controller';

const updateStatusSchema = z.object({
  params: z.object({ id: objectIdSchema }),
  body: z.object({ status: z.enum([USER_STATUS.ACTIVE, USER_STATUS.BLOCKED]) }).strict(),
});

// Mounted at /admin/users (moved from /users/all and /users/update-status).
// The full Users page (plans, stats, CSV) is a later phase.
export const adminUsersRoutes = Router();

adminUsersRoutes
  .get('/', adminAuth(), adminUsersController.listUsers)
  .patch(
    '/:id/status',
    adminAuth(),
    validateRequest(updateStatusSchema),
    adminUsersController.updateStatus,
  );
