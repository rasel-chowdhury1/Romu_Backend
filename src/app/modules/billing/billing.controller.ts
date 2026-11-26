import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { billingService } from './billing.service';

const getConfig = catchAsync(async (req: Request, res: Response) => {
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Billing config',
    data: await billingService.getConfig(req.user.userId),
  });
});

export const billingController = {
  getConfig,
};
