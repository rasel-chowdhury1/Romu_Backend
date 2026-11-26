import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { appContentService } from './appContent.service';
import { paginationQuery } from './appContent.validation';
import { DurationFilter } from './appContent.constants';

const ok = <T>(message: string, data: T) => ({
  statusCode: httpStatus.OK,
  success: true,
  message,
  data,
});

const getHome = catchAsync(async (req, res) => {
  const result = await appContentService.getHome(req.user.userId);
  sendResponse(res, ok('Home fetched successfully', result));
});

const getProfile = catchAsync(async (req, res) => {
  const result = await appContentService.getProfile(req.user.userId);
  sendResponse(res, ok('Profile fetched successfully', result));
});

const getLibrary = catchAsync(async (req, res) => {
  const result = await appContentService.getLibrary();
  sendResponse(res, ok('Library fetched successfully', result));
});

const getPopular = catchAsync(async (req, res) => {
  // validateRequest only validates; parse again for the coerced defaults.
  const { meta, practices } = await appContentService.getPopular(paginationQuery.parse(req.query));
  sendResponse(res, { ...ok('Popular practices fetched successfully', practices), meta });
});

const getCategoryPractices = catchAsync(async (req, res) => {
  const result = await appContentService.getCategoryPractices(
    req.params.slug,
    req.query.duration as DurationFilter | undefined,
  );
  sendResponse(res, ok('Category practices fetched successfully', result));
});

const getPracticeDetail = catchAsync(async (req, res) => {
  const result = await appContentService.getPracticeDetail(req.params.id, req.user.userId);
  sendResponse(res, ok('Practice fetched successfully', result));
});

const getBreathwork = catchAsync(async (req, res) => {
  const result = await appContentService.getBreathwork();
  sendResponse(res, ok('Breathwork fetched successfully', result));
});

const getUpNext = catchAsync(async (req, res) => {
  const result = await appContentService.getUpNext(req.params.id);
  sendResponse(res, ok('Up next fetched successfully', result));
});

export const appContentController = {
  getHome,
  getProfile,
  getLibrary,
  getPopular,
  getCategoryPractices,
  getPracticeDetail,
  getBreathwork,
  getUpNext,
};
