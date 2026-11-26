import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { storeNotificationService } from './storeNotification.service';

// Both stores only need a quick 2xx: the notification is stored before we
// answer and processed right after. Duplicates also get 200.
const reply = (res: Response, result: { id: unknown; duplicate: boolean }) =>
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: result.duplicate ? 'Already received' : 'Received',
    data: null,
  });

const apple = catchAsync(async (req: Request, res: Response) => {
  const result = await storeNotificationService.receiveApple(req.body?.signedPayload);
  reply(res, result);
  if (result.id) storeNotificationService.processInBackground(result.id);
});

const google = catchAsync(async (req: Request, res: Response) => {
  const result = await storeNotificationService.receiveGoogle(req.get('authorization'), req.body ?? {});
  reply(res, result);
  if (result.id) storeNotificationService.processInBackground(result.id);
});

export const storeNotificationController = {
  apple,
  google,
};
