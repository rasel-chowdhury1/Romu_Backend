import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { userService } from '../user/user.service';
import { adminUsersService } from './adminUsers.service';
import { adminUsersExportService } from './adminUsers.export';

// Allow-listed rows only (adminUsers.serializer); the query is validated strictly.
const listUsers = catchAsync(async (req, res) => {
  const { meta, data } = await adminUsersService.listUsers(req.query);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Users fetched successfully',
    meta,
    data,
  });
});

// M3 status cards: every user per subscriptionStatus, filters ignored.
const countUsers = catchAsync(async (_req, res) => {
  const data = await adminUsersService.countUsers();

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User counts fetched successfully',
    data,
  });
});

// M6a: a CSV file, not the JSON envelope, so this is the one handler without
// sendResponse: the service streams the rows straight into `res`. Errors
// before the first byte (validation, audit write) still reach the JSON
// error handler through catchAsync.
const exportUsers = catchAsync(async (req, res) => {
  await adminUsersExportService.exportUsers(req.query, req.admin.adminId, res);
});

// Block signs the user out everywhere; audited.
const updateStatus = catchAsync(async (req, res) => {
  const user = await userService.updateUserStatus(req.params.id, req.body.status, req.admin.adminId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User status updated successfully',
    data: { id: user._id, status: user.status, blockedAt: user.blockedAt ?? null },
  });
});

const getUser = catchAsync(async (req, res) => {
  const data = await adminUsersService.getUser(req.params.id);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User fetched successfully',
    data,
  });
});

// M7: hard delete. A still-renewing store subscription is returned, not cancelled.
const deleteUser = catchAsync(async (req, res) => {
  const data = await adminUsersService.deleteUser(req.params.id, req.admin.adminId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User deleted successfully',
    data,
  });
});

export const adminUsersController = {
  listUsers,
  countUsers,
  exportUsers,
  getUser,
  updateStatus,
  deleteUser,
};
