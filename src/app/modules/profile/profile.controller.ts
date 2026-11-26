import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { profileService } from './profile.service';

const ok = <T>(message: string, data: T) => ({ statusCode: httpStatus.OK, success: true, message, data });

const getProfile = catchAsync(async (req, res) => {
  sendResponse(res, ok('Profile fetched successfully', await profileService.getProfile(req.user.userId)));
});

const updateProfile = catchAsync(async (req, res) => {
  sendResponse(res, ok('Profile updated', await profileService.updateProfile(req.user.userId, req.body)));
});

const setAvatar = catchAsync(async (req, res) => {
  sendResponse(res, ok('Avatar updated', await profileService.setAvatar(req.user.userId, req.file?.buffer)));
});

const requestEmailChange = catchAsync(async (req, res) => {
  const result = await profileService.requestEmailChange(req.user.userId, req.body.email);
  sendResponse(res, ok('A code was sent to the new email address', result));
});

const verifyEmailChange = catchAsync(async (req, res) => {
  sendResponse(res, ok('Email updated', await profileService.verifyEmailChange(req.user.userId, req.body.otp)));
});

const changePassword = catchAsync(async (req, res) => {
  const tokens = await profileService.changePassword(req.user.userId, req.user.sid, req.body);
  sendResponse(res, ok('Password changed. Other devices were signed out.', tokens));
});

const setLanguage = catchAsync(async (req, res) => {
  sendResponse(res, ok('Language updated', await profileService.setLanguage(req.user.userId, req.body.language)));
});

const getNotificationPreferences = catchAsync(async (req, res) => {
  const result = await profileService.getNotificationPreferences(req.user.userId);
  sendResponse(res, ok('Notification preferences fetched successfully', result));
});

const updateNotificationPreferences = catchAsync(async (req, res) => {
  const result = await profileService.updateNotificationPreferences(req.user.userId, req.body);
  sendResponse(res, ok('Notification preferences updated', result));
});

export const profileController = {
  getProfile,
  updateProfile,
  setAvatar,
  requestEmailChange,
  verifyEmailChange,
  changePassword,
  setLanguage,
  getNotificationPreferences,
  updateNotificationPreferences,
};
