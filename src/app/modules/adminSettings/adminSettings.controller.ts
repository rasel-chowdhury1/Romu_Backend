import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { setRefreshCookie } from '../adminAuth/adminAuth.cookie';
import { adminSettingsService } from './adminSettings.service';

const getProfile = catchAsync(async (req: Request, res: Response) => {
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Profile retrieved',
    data: await adminSettingsService.getProfile(req.admin.adminId),
  });
});

const updateProfile = catchAsync(async (req: Request, res: Response) => {
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Profile saved',
    data: await adminSettingsService.updateProfile(req.admin.adminId, req.body),
  });
});

const changePassword = catchAsync(async (req: Request, res: Response) => {
  const { accessToken, refreshToken, keepSignedIn } = await adminSettingsService.changePassword(
    req.admin.adminId,
    req.admin.sid,
    req.body,
  );
  setRefreshCookie(res, refreshToken, keepSignedIn);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Password updated. Other sessions were signed out.',
    data: { accessToken },
  });
});

const getPlans = catchAsync(async (_req: Request, res: Response) => {
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Subscription plans',
    data: adminSettingsService.getPlans(),
  });
});

export const adminSettingsController = {
  getProfile,
  updateProfile,
  changePassword,
  getPlans,
};
