import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { userService } from './user.service';

import httpStatus from 'http-status';
import { getTokenFromRequest } from '../../utils/tokenManage';
import { pickLanguage } from '../../utils/language';


const createUser = catchAsync(async (req: Request, res: Response) => {

  const createUserToken = await userService.createUserToken(req.body, {
    language: pickLanguage(req.headers['accept-language']),
  });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Check email for OTP',
    data:  createUserToken ,
  });
});


const userCreateVarification = catchAsync(async (req, res) => {
  const token = getTokenFromRequest(req);

  const { otp, device, rememberMe, timezone } = req.body;
  const newUser = await userService.otpVerifyAndCreateUser({
    otp,
    token,
    context: { device, rememberMe, timezone },
  });

  return sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User create successfully',
    data: newUser,
  });
});

const updateMyProfile = catchAsync(async (req: Request, res: Response) => {
  // Avatars go through POST /app/profile/avatar (validated, resized).
  const result = await userService.updateUser(req.user.userId, req.body);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'profile updated successfully',
    data: result,
  });
});

const updateUserStatus = catchAsync(async (req, res) => {

  const result = await userService.updateUserStatus(req.params.userId, req.body.status);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User status updated successfully',
    data: result,
  });

});


const getMyProfile = catchAsync(async (req, res) => {
   const { userId } = req.user;

  const result = await userService.getMyProfile(userId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Profile fetched successfully',
    data: result,
  });
})

// "What brings you to Romù?"
const setOnboardingGoal = catchAsync(async (req, res) => {
  const result = await userService.setOnboardingGoal(req.user.userId, req.body.goal);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Onboarding goal saved',
    data: result,
  });
});

// Requires { confirm: "DELETE" } (checked by Zod).
const deleteMyAccount = catchAsync(async (req, res) => {
  await userService.deleteAccount(req.user.userId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Account deleted',
    data: null,
  });
});

const getAllUsers = catchAsync(async (req, res) => {
  const { meta, result } = await userService.getAllUsers(req.query);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Users fetched successfully',
    meta,
    data: result,
  });
})


export const userController = {
  createUser,
  userCreateVarification,
  updateMyProfile,
  updateUserStatus,
  getMyProfile,
  setOnboardingGoal,
  deleteMyAccount,
  getAllUsers,
};
