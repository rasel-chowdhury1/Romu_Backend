import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { ADMIN_PASSWORD, createAdmin, loginAdmin } from '../helpers/admins';

jest.mock('../../src/app/utils/eamilNotifiacation', () => ({
  otpSendEmail: jest.fn().mockResolvedValue(undefined),
  sendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
  adminPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
}));

import app from '../../src/app';
import { adminPasswordResetEmail } from '../../src/app/utils/eamilNotifiacation';
import { AdminPasswordReset } from '../../src/app/modules/adminPasswordReset/adminPasswordReset.model';
import { AdminSession } from '../../src/app/modules/adminSession/adminSession.model';

const sent = adminPasswordResetEmail as jest.Mock;
const flush = () => new Promise((r) => setImmediate(r));

const forgot = (email: string) => request(app).post('/api/v1/admin/auth/forgot-password').send({ email });
const reset = (token: string, password = 'brand-new-pass') =>
  request(app).post('/api/v1/admin/auth/reset-password').send({ token, password });

// The token from the emailed link.
const lastToken = async () => {
  await flush();
  const { link } = sent.mock.calls.at(-1)![0] as { link: string };
  return new URL(link).searchParams.get('token')!;
};

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(async () => {
  await clearTestDb();
  sent.mockClear();
});
afterAll(disconnectTestDb);

describe('POST /admin/auth/forgot-password', () => {
  it('emails a 30-minute link to the Studio and stores only the token hash', async () => {
    await createAdmin();
    const res = await forgot('Amanda@romu.test').expect(200);
    expect(res.body.data).toBeNull();

    await flush();
    expect(sent).toHaveBeenCalledTimes(1);
    const mail = sent.mock.calls[0][0];
    expect(mail).toMatchObject({ sentTo: 'amanda@romu.test', name: 'Amanda' });
    expect(mail.link).toMatch(/^https:\/\/studio\.romu\.test\/reset-password\?token=[A-Za-z0-9_-]{43}$/);

    const token = await lastToken();
    const stored = await AdminPasswordReset.findOne().lean();
    expect(stored!.tokenHash).not.toBe(token);
    expect(stored!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const minutes = (stored!.expiresAt.getTime() - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(29.9);
    expect(minutes).toBeLessThanOrEqual(30);
  });

  it('answers the same for unknown and deactivated emails, and sends nothing', async () => {
    await createAdmin('gone@romu.test', { isActive: false });
    const known = await (async () => {
      await createAdmin();
      return forgot('amanda@romu.test').expect(200);
    })();
    sent.mockClear();

    const unknown = await forgot('nobody@romu.test').expect(200);
    const inactive = await forgot('gone@romu.test').expect(200);
    expect(unknown.body.message).toBe(known.body.message);
    expect(inactive.body.message).toBe(known.body.message);

    await flush();
    expect(sent).not.toHaveBeenCalled();
  });

  it('sends nothing more within 60 s of the last link', async () => {
    await createAdmin();
    await forgot('amanda@romu.test').expect(200);
    await forgot('amanda@romu.test').expect(200);
    await flush();
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe('POST /admin/auth/reset-password', () => {
  it('sets the new password and signs the admin out everywhere', async () => {
    await createAdmin();
    const session = await loginAdmin();
    await forgot('amanda@romu.test');
    const token = await lastToken();

    await reset(token).expect(200);

    expect(await AdminSession.countDocuments({ revokedAt: null })).toBe(0);
    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', session.cookie).expect(401);
    await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: 'amanda@romu.test', password: ADMIN_PASSWORD })
      .expect(401);
    await loginAdmin('amanda@romu.test', false, 'brand-new-pass');
  });

  it('works once', async () => {
    await createAdmin();
    await forgot('amanda@romu.test');
    const token = await lastToken();

    await reset(token).expect(200);
    const again = await reset(token, 'another-pass-2').expect(400);
    expect(again.body.message).toMatch(/invalid or has expired/);
  });

  it('expires after 30 minutes', async () => {
    await createAdmin();
    await forgot('amanda@romu.test');
    const token = await lastToken();
    await AdminPasswordReset.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });

    await reset(token).expect(400);
    await loginAdmin(); // old password still works
  });

  it('only the newest link works', async () => {
    await createAdmin();
    await forgot('amanda@romu.test');
    const first = await lastToken();
    // createdAt is immutable through Mongoose: past the 60 s cooldown via the raw collection.
    await AdminPasswordReset.collection.updateMany({}, { $set: { createdAt: new Date(Date.now() - 2 * 60 * 1000) } });

    await forgot('amanda@romu.test');
    const second = await lastToken();
    expect(second).not.toBe(first);

    await reset(first).expect(400);
    await reset(second).expect(200);
  });

  it('rejects unknown tokens and short passwords', async () => {
    await reset('x'.repeat(43)).expect(400);
    await createAdmin();
    await forgot('amanda@romu.test');
    await reset(await lastToken(), 'short').expect(400);
  });
});
