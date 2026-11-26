import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { practiceSessionController } from './practiceSession.controller';
import { practiceSessionValidation } from './practiceSession.validation';

// Mounted at /app/sessions. Stats belong to app users, not admins.
export const practiceSessionRoutes = Router();

practiceSessionRoutes
  .post(
    '/start',
    auth(),
    validateRequest(practiceSessionValidation.startSchema),
    practiceSessionController.startSession,
  )

  .patch(
    '/:clientSessionId/progress',
    auth(),
    validateRequest(practiceSessionValidation.progressSchema),
    practiceSessionController.updateProgress,
  )

  .post(
    '/:clientSessionId/complete',
    auth(),
    validateRequest(practiceSessionValidation.completeSchema),
    practiceSessionController.completeSession,
  );
