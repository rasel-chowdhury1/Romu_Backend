import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';

jest.mock('../../src/app/utils/eamilNotifiacation', () => ({
  otpSendEmail: jest.fn().mockResolvedValue(undefined),
  sendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
}));

import app from '../../src/app';
import config from '../../src/app/config';

// Limiters are skipped when NODE_ENV=test; switch it off for this file only.
// Each test file gets fresh modules, so the in-memory counters start at 0.
const hammer = async (times: number, send: () => request.Test) => {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) statuses.push((await send()).status);
  return statuses;
};

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
  config.NODE_ENV = 'production';
});
afterAll(async () => {
  config.NODE_ENV = 'test';
  await clearTestDb();
  await disconnectTestDb();
});

describe('rate limits (per IP, 15 min)', () => {
  it('login: 10 attempts, then 429', async () => {
    const statuses = await hammer(11, () =>
      request(app).post('/api/v1/auth/login').send({ email: 'x@example.com', password: 'Wrong1234' }),
    );
    expect(statuses.slice(0, 10)).not.toContain(429);
    expect(statuses[10]).toBe(429);
  });

  it('forgot password: 5 requests, then 429', async () => {
    const statuses = await hammer(6, () =>
      request(app).post('/api/v1/auth/forgot-password-otpByEmail').send({ email: 'x@example.com' }),
    );
    expect(statuses.slice(0, 5)).not.toContain(429);
    expect(statuses[5]).toBe(429);
  });

  it('OTP verify: 10 attempts, then 429', async () => {
    const statuses = await hammer(11, () =>
      request(app)
        .post('/api/v1/users/create-user-verify-otp')
        .set('Authorization', 'Bearer not-a-token')
        .send({ otp: '123456' }),
    );
    expect(statuses.slice(0, 10)).not.toContain(429);
    expect(statuses[10]).toBe(429);
  });

  it('OTP resend: 3 requests, then 429', async () => {
    const statuses = await hammer(4, () =>
      request(app).patch('/api/v1/otp/resend-otp').set('Authorization', 'Bearer not-a-token'),
    );
    expect(statuses.slice(0, 3)).not.toContain(429);
    expect(statuses[3]).toBe(429);
  });
});
