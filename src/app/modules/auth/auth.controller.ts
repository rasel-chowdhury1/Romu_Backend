import catchAsync from '../../utils/catchAsync';
import { Request, Response } from 'express';
import { authServices } from './auth.service';
import { socialAuthService } from './socialAuth.service';
import sendResponse from '../../utils/sendResponse';
import httpStatus from 'http-status';
import { getTokenFromRequest } from '../../utils/tokenManage';


// login
const login = catchAsync(async (req: Request, res: Response) => {
  const result = await authServices.login(req.body);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Logged in successfully',
    data: result,
  });
});

// Apple / Google sign-in (also signs up and links accounts)
const socialSignIn = catchAsync(async (req: Request, res: Response) => {
  const result = await socialAuthService.socialSignIn(req.body);

  sendResponse(res, {
    statusCode: result.isNewUser ? httpStatus.CREATED : httpStatus.OK,
    success: true,
    message: 'Signed in successfully',
    data: result,
  });
});

// logout: revokes the current session
const logout = catchAsync(async (req: Request, res: Response) => {
  const { userId, sid } = req.user;
  await authServices.logout({ userId, sid });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Logged out successfully',
    data: null,
  });
});

// change password
const changePassword = catchAsync(async (req: Request, res: Response) => {
  const { userId, sid } = req.user;
  const { newPassword, oldPassword } = req.body;

  const result = await authServices.changePassword({
    userId,
    sid,
    newPassword,
    oldPassword,
  });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Password changed successfully',
    data: result,
  });
});

// forgot password
const forgotPassword = catchAsync(async (req: Request, res: Response) => {
  const { email } = req.body;

  const result = await authServices.forgotPasswordByEmail(email);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'An OTP sent to your email!',
    data: result,
  });
});

// forgot password
const forgotPasswordOtpMatch = catchAsync(
  async (req: Request, res: Response) => {
    const token = getTokenFromRequest(req);

    const { otp } = req.body;

    const result = await authServices.forgotPasswordOtpMatch({ otp, token });

    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Otp match successfully',
      data: result,
    });
  },
);

// reset password
const resetPassword = catchAsync(async (req: Request, res: Response) => {
  const token = getTokenFromRequest(req);

  const { newPassword, confirmPassword } = req.body;

  const result = await authServices.resetPassword({
    token,
    newPassword,
    confirmPassword,
  });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Password reset successfully',
    data: result,
  });
});

// refresh: exchanges a refresh token for a new access + refresh token pair
const refreshToken = catchAsync(async (req: Request, res: Response) => {
  const result = await authServices.refreshToken(req.body);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Tokens refreshed successfully',
    data: result,
  });
});

export const authControllers = {
  login,
  socialSignIn,
  logout,
  changePassword,
  forgotPassword,
  forgotPasswordOtpMatch,
  resetPassword,
  refreshToken,
};
