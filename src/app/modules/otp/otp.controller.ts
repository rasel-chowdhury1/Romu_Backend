import catchAsync from '../../utils/catchAsync';
import { otpServices } from './otp.service';
import sendResponse from '../../utils/sendResponse';
import { Request, Response } from 'express';
import httpStatus from 'http-status';
import { getTokenFromRequest } from '../../utils/tokenManage';

const resendOtp = catchAsync(async (req: Request, res: Response) => {
  const token = getTokenFromRequest(req);

  await otpServices.resendCode({ token });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'OTP Resent successfully',
    data: {},
  });
});

export const otpControllers = {
  resendOtp,
};
