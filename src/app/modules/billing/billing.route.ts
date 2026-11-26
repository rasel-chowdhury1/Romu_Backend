import { Router } from 'express';
import auth from '../../middleware/auth';
import { billingController } from './billing.controller';

// Mounted at /app/billing (app users).
export const billingRoutes = Router();

billingRoutes.get('/config', auth(), billingController.getConfig);
