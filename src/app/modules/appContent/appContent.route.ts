import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import requirePremium from '../../middleware/requirePremium';
import { appContentController } from './appContent.controller';
import { appContentValidation } from './appContent.validation';

// App screens (SPEC §9). Admins can call them too, to preview content.
const appUser = auth();

export const appContentRoutes = Router();

appContentRoutes
  .get('/home', appUser, appContentController.getHome)

  .get('/library', appUser, appContentController.getLibrary)

  .get(
    '/library/popular',
    appUser,
    validateRequest(appContentValidation.popularSchema),
    appContentController.getPopular,
  )

  .get(
    '/categories/:slug/practices',
    appUser,
    validateRequest(appContentValidation.categoryPracticesSchema),
    appContentController.getCategoryPractices,
  )

  .get('/breathwork', appUser, appContentController.getBreathwork)

  // Detail carries the audio fields, so it is the premium gate.
  .get(
    '/practices/:id',
    appUser,
    validateRequest(appContentValidation.practiceIdSchema),
    requirePremium,
    appContentController.getPracticeDetail,
  )

  .get(
    '/practices/:id/up-next',
    appUser,
    validateRequest(appContentValidation.practiceIdSchema),
    appContentController.getUpNext,
  );
