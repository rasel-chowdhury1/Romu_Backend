import { Router } from 'express';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { favoriteController } from './favorite.controller';
import { favoriteValidation } from './favorite.validation';

// Mounted at /app/favorites
export const favoriteRoutes = Router();

favoriteRoutes
  .get(
    '/',
    auth(),
    validateRequest(favoriteValidation.listSchema),
    favoriteController.listFavorites,
  )

  .put(
    '/:practiceId',
    auth(),
    validateRequest(favoriteValidation.practiceParams),
    favoriteController.addFavorite,
  )

  .delete(
    '/:practiceId',
    auth(),
    validateRequest(favoriteValidation.practiceParams),
    favoriteController.removeFavorite,
  );
