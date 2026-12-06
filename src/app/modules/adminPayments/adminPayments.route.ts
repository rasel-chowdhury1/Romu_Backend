import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { limiter } from '../../utils/limiter';
import { ADMIN_ROLE } from '../admin/admin.constants';
import { adminPaymentsController } from './adminPayments.controller';
import { adminPaymentsValidation } from './adminPayments.validation';

// Mounted at /admin/payments (M4 list, M6b CSV). Owner only, like earnings
// and the users export: editors get 403.
export const adminPaymentsRoutes = Router();

adminPaymentsRoutes
  .get(
    '/',
    adminAuth(ADMIN_ROLE.OWNER),
    validateRequest(adminPaymentsValidation.listSchema),
    adminPaymentsController.listPayments,
  )
  .get(
    '/export.csv',
    limiter.exportLimiter,
    adminAuth(ADMIN_ROLE.OWNER),
    validateRequest(adminPaymentsValidation.exportSchema),
    adminPaymentsController.exportPayments,
  );
