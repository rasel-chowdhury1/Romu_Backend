import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { PracticeType } from '../practice/practice.constants';
import { favoriteService } from './favorite.service';

const addFavorite = catchAsync(async (req, res) => {
  const result = await favoriteService.addFavorite(req.user.userId, req.params.practiceId);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Saved to favorites', data: result });
});

const removeFavorite = catchAsync(async (req, res) => {
  const result = await favoriteService.removeFavorite(req.user.userId, req.params.practiceId);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Removed from favorites', data: result });
});

const listFavorites = catchAsync(async (req, res) => {
  const result = await favoriteService.listFavorites(
    req.user.userId,
    req.query.type as PracticeType | undefined,
  );
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Favorites fetched successfully', data: result });
});

export const favoriteController = {
  addFavorite,
  removeFavorite,
  listFavorites,
};
