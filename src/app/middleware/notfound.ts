import { Request, Response } from 'express';

const httpStatus = { BAD_REQUEST: 400, OK: 200, NOT_FOUND: 404 };

const notFound = (_req: Request, res: Response) => {
  res.status(httpStatus.NOT_FOUND).json({
    success: false,
    message: 'API Not Found !!',
    error: '',
  });
};

export default notFound;
