import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { userService } from '../user/user.service';
import { adminUsersService } from './adminUsers.service';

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

export const adminUsersController = {
  listUsers,
  updateStatus,
};
