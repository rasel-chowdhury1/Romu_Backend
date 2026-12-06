import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { adminPaymentsService } from './adminPayments.service';
import { adminPaymentsExportService } from './adminPayments.export';

// Allow-listed rows only (adminPayments.serializer); the query is validated strictly.
const listPayments = catchAsync(async (req, res) => {
  const { meta, data } = await adminPaymentsService.listPayments(req.query);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Payments fetched successfully',
    meta,
    data,
  });
});

// M6b: a CSV file, so no sendResponse (as M6a): the service streams into
// `res`. Errors before the first byte still reach the JSON error handler.
const exportPayments = catchAsync(async (req, res) => {
  await adminPaymentsExportService.exportPayments(req.query, req.admin.adminId, res);
});

export const adminPaymentsController = {
  listPayments,
  exportPayments,
};
