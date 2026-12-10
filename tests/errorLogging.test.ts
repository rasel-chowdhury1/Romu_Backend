// Every 500 reaches the console logger with its stack (app.log alone is file-only, so a 500
// used to leave nothing in the `npm run dev` terminal). Client errors (4xx) are not logged there.
jest.mock('../src/app/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
  errorLineLogger: { error: jest.fn() },
}));

import express from 'express';
import request from 'supertest';
import AppError from '../src/app/error/AppError';
import globalErrorHandler from '../src/app/middleware/globalErrorhandler';
import { errorLineLogger, logger } from '../src/app/utils/logger';

const probe = express();
probe.get('/crash', () => {
  throw new Error('"expiresIn" should be a number of seconds or string representing a timespan');
});
probe.get('/app-500', () => {
  throw new AppError(500, 'Store unreachable');
});
probe.get('/bad-request', () => {
  throw new AppError(400, 'OTP did not match');
});
probe.use(globalErrorHandler);

const consoleError = logger.error as jest.Mock;

afterEach(() => jest.clearAllMocks());

it('logs an unexpected 500 with its method, URL and stack', async () => {
  const res = await request(probe).get('/crash');
  expect(res.status).toBe(500);
  expect(consoleError).toHaveBeenCalledTimes(1);
  const line = consoleError.mock.calls[0][0] as string;
  expect(line).toMatch(/^GET \/crash → 500: Error: "expiresIn" should be/);
  expect(line).toMatch(/\n\s+at /); // the stack
  expect(errorLineLogger.error).toHaveBeenCalledTimes(1); // app.log still gets it
});

it('logs an AppError 500 too', async () => {
  await request(probe).get('/app-500');
  expect(consoleError).toHaveBeenCalledWith(expect.stringMatching(/^GET \/app-500 → 500: .*Store unreachable/));
});

it('does not log client errors to the console', async () => {
  const res = await request(probe).get('/bad-request');
  expect(res.status).toBe(400);
  expect(consoleError).not.toHaveBeenCalled();
  expect(errorLineLogger.error).toHaveBeenCalledTimes(1);
});
