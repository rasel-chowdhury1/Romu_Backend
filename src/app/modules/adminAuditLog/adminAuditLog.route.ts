import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { adminAuditLogController } from './adminAuditLog.controller';
import { adminAuditLogValidation } from './adminAuditLog.validation';

// Mounted at /admin/audit-logs (M2): Overview "Recently updated" activity text.
export const adminAuditLogRoutes = Router();

adminAuditLogRoutes.get(
  '/',
  adminAuth(),
  validateRequest(adminAuditLogValidation.listSchema),
  adminAuditLogController.list,
);
