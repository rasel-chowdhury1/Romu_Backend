import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { adminEarningsService } from './adminEarnings.service';

const getSummary = catchAsync(async (req, res) => {
  const data = await adminEarningsService.getSummary({ month: req.query.month as string | undefined });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Earnings summary fetched successfully',
    data,
  });
});

export const adminEarningsController = {
  getSummary,
};
