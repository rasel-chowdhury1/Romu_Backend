import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { USER_ROLE } from '../user/user.constants';
import { practiceSessionController } from './practiceSession.controller';
import { practiceSessionValidation } from './practiceSession.validation';

// Mounted at /app/sessions. Stats belong to app users, not admins.
export const practiceSessionRoutes = Router();

practiceSessionRoutes
  .post(
    '/start',
    auth(USER_ROLE.USER),
    validateRequest(practiceSessionValidation.startSchema),
    practiceSessionController.startSession,
  )

  .patch(
    '/:clientSessionId/progress',
    auth(USER_ROLE.USER),
    validateRequest(practiceSessionValidation.progressSchema),
    practiceSessionController.updateProgress,
  )

  .post(
    '/:clientSessionId/complete',
    auth(USER_ROLE.USER),
    validateRequest(practiceSessionValidation.completeSchema),
    practiceSessionController.completeSession,
  );
