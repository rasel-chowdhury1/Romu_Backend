import { Router } from 'express';
import { z } from 'zod';
import adminAuth from '../../middleware/adminAuth';
import validateRequest from '../../middleware/validateRequest';
import { ADMIN_ROLE } from '../admin/admin.constants';
import { LANGUAGES } from '../user/user.constants';
import { LEGAL_TYPES } from './setting.model';
import { settingsController } from './setting.controller';

const getSchema = z.object({
  params: z.object({ type: z.enum(LEGAL_TYPES) }),
  query: z.object({ lang: z.enum(LANGUAGES).optional() }),
});

const putSchema = z.object({
  params: z.object({ type: z.enum(LEGAL_TYPES) }),
  body: z
    .object({
      content: z.string().trim().min(1, { message: 'Content is required' }).max(100_000),
      language: z.enum(LANGUAGES).optional(),
    })
    .strict(),
});

// Mounted at /admin/legal (moved from PUT /settings). Any admin can read;
// only the owner can publish (B9), and every change is audited.
export const adminLegalRoutes = Router();

adminLegalRoutes
  .get('/:type', adminAuth(), validateRequest(getSchema), settingsController.getLegalForAdmin)
  .put('/:type', adminAuth(ADMIN_ROLE.OWNER), validateRequest(putSchema), settingsController.saveLegal);
