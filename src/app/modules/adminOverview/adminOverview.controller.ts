import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { adminOverviewService } from './adminOverview.service';

const getOverview = catchAsync(async (_req, res) => {
  const data = await adminOverviewService.getOverview();

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Overview fetched successfully',
    data,
  });
});

export const adminOverviewController = {
  getOverview,
};
