import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { studioCategoryService } from './studioCategory.service';

const ok = (res: Response, message: string, data: unknown, statusCode: number = httpStatus.OK) =>
  sendResponse(res, { statusCode, success: true, message, data });

const list = catchAsync(async (_req: Request, res: Response) => {
  ok(res, 'Categories', await studioCategoryService.list());
});

const getOne = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Category', await studioCategoryService.getOne(req.params.id));
});

const create = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Category created', await studioCategoryService.create(req.admin.adminId, req.body), httpStatus.CREATED);
});

const update = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Changes saved', await studioCategoryService.update(req.admin.adminId, req.params.id, req.body));
});

const replaceIcon = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Icon replaced', await studioCategoryService.setIcon(req.admin.adminId, req.params.id, req.file?.buffer ?? Buffer.alloc(0)));
});

const removeIcon = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Icon removed', await studioCategoryService.setIcon(req.admin.adminId, req.params.id, null));
});

const remove = catchAsync(async (req: Request, res: Response) => {
  await studioCategoryService.remove(req.admin.adminId, req.params.id);
  ok(res, 'Category deleted', null);
});

const moveAndDelete = catchAsync(async (req: Request, res: Response) => {
  ok(
    res,
    'Sessions moved and category deleted',
    await studioCategoryService.moveAndDelete(req.admin.adminId, req.params.id, req.body.targetCategoryId),
  );
});

export const studioCategoryController = {
  list,
  getOne,
  create,
  update,
  replaceIcon,
  removeIcon,
  remove,
  moveAndDelete,
};
