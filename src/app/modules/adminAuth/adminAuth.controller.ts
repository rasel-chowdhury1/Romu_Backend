import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { adminAuthService } from './adminAuth.service';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './adminAuth.cookie';

const clientOf = (req: Request) => ({ ip: req.ip, userAgent: req.get('user-agent') });

// The refresh token only ever travels in the httpOnly cookie; the body gets
// the access token.
const login = catchAsync(async (req: Request, res: Response) => {
  const { refreshToken, keepSignedIn, accessToken, admin } = await adminAuthService.login(
    req.body,
    clientOf(req),
  );
  setRefreshCookie(res, refreshToken, keepSignedIn);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Signed in successfully',
    data: { accessToken, admin },
  });
});

const refresh = catchAsync(async (req: Request, res: Response) => {
  try {
    const { refreshToken, keepSignedIn, accessToken, admin } = await adminAuthService.refresh(
      readRefreshCookie(req),
    );
    setRefreshCookie(res, refreshToken, keepSignedIn);

    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Session refreshed',
      data: { accessToken, admin },
    });
  } catch (err) {
    clearRefreshCookie(res);
    throw err;
  }
});

const logout = catchAsync(async (req: Request, res: Response) => {
  await adminAuthService.logout(readRefreshCookie(req));
  clearRefreshCookie(res);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Signed out',
    data: null,
  });
});

export const adminAuthController = {
  login,
  refresh,
  logout,
};
