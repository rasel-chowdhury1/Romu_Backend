import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { ADMIN_ROLE } from '../admin/admin.constants';
import { adminEarningsController } from './adminEarnings.controller';
import { adminEarningsValidation } from './adminEarnings.validation';

// Mounted at /admin/earnings (M5). Earnings are the owner's only (2026-12-06):
// editors get 403. Read only, not audited.
export const adminEarningsRoutes = Router();

adminEarningsRoutes.get(
  '/summary',
  adminAuth(ADMIN_ROLE.OWNER),
  validateRequest(adminEarningsValidation.summarySchema),
  adminEarningsController.getSummary,
);
