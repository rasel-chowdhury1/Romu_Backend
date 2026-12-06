import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { adminOverviewController } from './adminOverview.controller';
import { adminOverviewValidation } from './adminOverview.validation';

// Mounted at /admin/overview (M1): users block (D1, M3 footer) and, for the
// owner only, the earnings block (M5).
export const adminOverviewRoutes = Router();

adminOverviewRoutes.get(
  '/',
  adminAuth(),
  validateRequest(adminOverviewValidation.getSchema),
  adminOverviewController.getOverview,
);
