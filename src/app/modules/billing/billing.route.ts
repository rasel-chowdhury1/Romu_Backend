import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { billingController } from './billing.controller';
import { billingValidation } from './billing.validation';

// Mounted at /app/billing (app users).
export const billingRoutes = Router();

billingRoutes
  .get('/config', auth(), billingController.getConfig)
  .get('/subscription', auth(), billingController.getSubscription)
  .post('/verify', auth(), validateRequest(billingValidation.verifySchema), billingController.verify)
  .post('/restore', auth(), validateRequest(billingValidation.restoreSchema), billingController.restore);
