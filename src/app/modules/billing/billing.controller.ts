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

// 202 while a Google purchase is still pending payment.
const verify = catchAsync(async (req: Request, res: Response) => {
  const result = await billingService.verifyPurchase(req.user.userId, req.body);
  sendResponse(res, {
    statusCode: result.pending ? httpStatus.ACCEPTED : httpStatus.OK,
    success: true,
    message: result.pending ? 'Purchase pending' : 'Purchase verified',
    data: result,
  });
});

const restore = catchAsync(async (req: Request, res: Response) => {
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Purchases restored',
    data: await billingService.restore(req.user.userId, req.body),
  });
});

const getSubscription = catchAsync(async (req: Request, res: Response) => {
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Subscription',
    data: await billingService.getSubscription(req.user.userId),
  });
});

export const billingController = {
  getConfig,
  verify,
  restore,
  getSubscription,
};
