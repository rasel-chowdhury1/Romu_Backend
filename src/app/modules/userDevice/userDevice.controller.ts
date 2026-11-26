import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { userDeviceService } from './userDevice.service';

const updateDevice = catchAsync(async (req, res) => {
  const result = await userDeviceService.updateDevice(req.user.userId, req.params.deviceId, req.body);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Device updated', data: result });
});

export const userDeviceController = {
  updateDevice,
};
