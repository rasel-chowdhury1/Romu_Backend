import { Router } from 'express';
import adminAuth from '../../middleware/adminAuth';
import memoryUpload from '../../middleware/memoryUpload';
import validateRequest from '../../middleware/validateRequest';
import { ICON_MAX_UPLOAD_BYTES, UPLOAD_FIELDS } from '../studioPractice/studioPractice.constants';
import { studioCategoryController as c } from './studioCategory.controller';
import { studioCategoryValidation as v } from './studioCategory.validation';

// Mounted at /admin/categories (Content Studio → Categories).
export const studioCategoryRoutes = Router();

studioCategoryRoutes
  .get('/', adminAuth(), c.list)
  .post('/', adminAuth(), validateRequest(v.createSchema), c.create)
  .get('/:id', adminAuth(), validateRequest(v.idSchema), c.getOne)
  .patch('/:id', adminAuth(), validateRequest(v.updateSchema), c.update)
  .delete('/:id', adminAuth(), validateRequest(v.idSchema), c.remove)
  .post('/:id/move-and-delete', adminAuth(), validateRequest(v.moveAndDeleteSchema), c.moveAndDelete)
  .put(
    '/:id/icon',
    adminAuth(),
    memoryUpload(UPLOAD_FIELDS.icon, ICON_MAX_UPLOAD_BYTES),
    validateRequest(v.idSchema),
    c.replaceIcon,
  )
  .delete('/:id/icon', adminAuth(), validateRequest(v.idSchema), c.removeIcon);
