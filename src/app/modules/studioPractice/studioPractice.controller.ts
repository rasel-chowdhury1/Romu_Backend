import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { studioPracticeService } from './studioPractice.service';

const ok = (res: Response, message: string, data: unknown, statusCode: number = httpStatus.OK) =>
  sendResponse(res, { statusCode, success: true, message, data });

const list = catchAsync(async (req: Request, res: Response) => {
  const { meta, data } = await studioPracticeService.list(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Practices', meta, data });
});

const getDetail = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Practice', await studioPracticeService.getDetail(req.params.id));
});

// `replacedFeatured` is set when turning Featured on took it from another
// practice ("Turning this on replaced …").
const create = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Practice created', await studioPracticeService.create(req.admin.adminId, req.body), httpStatus.CREATED);
});

const update = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Changes saved', await studioPracticeService.update(req.admin.adminId, req.params.id, req.body));
});

const remove = catchAsync(async (req: Request, res: Response) => {
  await studioPracticeService.remove(req.admin.adminId, req.params.id);
  ok(res, 'Practice deleted', null);
});

const bulk = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Bulk action done', await studioPracticeService.bulk(req.admin.adminId, req.body.action, req.body.ids));
});

const replaceAudio = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Audio uploaded', await studioPracticeService.replaceAudio(req.admin.adminId, req.params.id, req.file));
});

const replaceCover = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Cover replaced', await studioPracticeService.replaceCover(req.admin.adminId, req.params.id, req.file?.buffer));
});

const replaceIcon = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Icon replaced', await studioPracticeService.replaceIcon(req.admin.adminId, req.params.id, req.file?.buffer));
});

export const studioPracticeController = {
  list,
  getDetail,
  create,
  update,
  remove,
  bulk,
  replaceAudio,
  replaceCover,
  replaceIcon,
};
