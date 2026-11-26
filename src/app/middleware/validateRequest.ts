import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
// Zod 3-compatible default messages (loaded before any schema runs).
import '../utils/zodMessages';
import catchAsync from '../utils/catchAsync';

// Schemas describe any of: body, params, query, files, file, cookies,
// e.g. z.object({ body: z.object({...}), params: z.object({...}) }).
// Parsing validates only; req values are not replaced.
const validateRequest = (schema: z.ZodType) => {
  return catchAsync(async (req: Request, res: Response, next: NextFunction) => {
    await schema.parseAsync({
      body: req.body,
      params: req.params,
      query: req.query,
      files: req.files,
      file: req.file,
      cookies: req.cookies,
    });

    next();
  });
};

export default validateRequest;
