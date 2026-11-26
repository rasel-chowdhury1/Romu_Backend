import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { USER_ROLE } from '../user/user.constants';
import { favoriteController } from './favorite.controller';
import { favoriteValidation } from './favorite.validation';

// Mounted at /app/favorites
export const favoriteRoutes = Router();

favoriteRoutes
  .get(
    '/',
    auth(USER_ROLE.USER),
    validateRequest(favoriteValidation.listSchema),
    favoriteController.listFavorites,
  )

  .put(
    '/:practiceId',
    auth(USER_ROLE.USER),
    validateRequest(favoriteValidation.practiceParams),
    favoriteController.addFavorite,
  )

  .delete(
    '/:practiceId',
    auth(USER_ROLE.USER),
    validateRequest(favoriteValidation.practiceParams),
    favoriteController.removeFavorite,
  );
