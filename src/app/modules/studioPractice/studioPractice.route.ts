import { Router } from 'express';
import config from '../../config';
import adminAuth from '../../middleware/adminAuth';
import diskUpload from '../../middleware/diskUpload';
import memoryUpload from '../../middleware/memoryUpload';
import validateRequest from '../../middleware/validateRequest';
import { studioPracticeController as c } from './studioPractice.controller';
import { studioPracticeValidation as v } from './studioPractice.validation';
import { COVER_MAX_UPLOAD_BYTES, ICON_MAX_UPLOAD_BYTES, UPLOAD_FIELDS } from './studioPractice.constants';

// Mounted at /admin/practices (Content Studio → Meditation & Breathing).
export const studioPracticeRoutes = Router();

studioPracticeRoutes
  .get('/', adminAuth(), validateRequest(v.listSchema), c.list)
  .post('/', adminAuth(), validateRequest(v.createSchema), c.create)
  .post('/bulk', adminAuth(), validateRequest(v.bulkSchema), c.bulk)
  .get('/:id', adminAuth(), validateRequest(v.idSchema), c.getDetail)
  .patch('/:id', adminAuth(), validateRequest(v.updateSchema), c.update)
  .delete('/:id', adminAuth(), validateRequest(v.idSchema), c.remove)
  // Files: multipart, one file each. Audio streams to a temp file on disk.
  .put(
    '/:id/audio',
    adminAuth(),
    diskUpload(UPLOAD_FIELDS.audio, config.audio_max_upload_mb * 1024 * 1024),
    validateRequest(v.idSchema),
    c.replaceAudio,
  )
  .put(
    '/:id/cover',
    adminAuth(),
    memoryUpload(UPLOAD_FIELDS.cover, COVER_MAX_UPLOAD_BYTES),
    validateRequest(v.idSchema),
    c.replaceCover,
  )
  .put(
    '/:id/icon',
    adminAuth(),
    memoryUpload(UPLOAD_FIELDS.icon, ICON_MAX_UPLOAD_BYTES),
    validateRequest(v.idSchema),
    c.replaceIcon,
  );
