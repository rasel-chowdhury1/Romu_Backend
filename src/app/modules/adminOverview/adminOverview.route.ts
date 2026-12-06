import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { adminOverviewController } from './adminOverview.controller';
import { adminOverviewValidation } from './adminOverview.validation';

// Mounted at /admin/overview (M1). Users block now; trial/subscribed with M3,
// earnings with M5.
export const adminOverviewRoutes = Router();

adminOverviewRoutes.get(
  '/',
  adminAuth(),
  validateRequest(adminOverviewValidation.getSchema),
  adminOverviewController.getOverview,
);
