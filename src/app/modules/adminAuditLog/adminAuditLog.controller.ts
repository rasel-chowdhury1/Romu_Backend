import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { adminAuditLogService } from './adminAuditLog.service';

// Read only, not audited. Allow-listed items (adminAuditLog.serializer).
const list = catchAsync(async (req, res) => {
  const { meta, data } = await adminAuditLogService.list(req.query);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Audit log fetched successfully',
    meta,
    data,
  });
});

export const adminAuditLogController = {
  list,
};
