import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { ADMIN_PASSWORD, createAdmin, loginAdmin, refreshCookieOf } from '../helpers/admins';
import app from '../../src/app';
import { AdminSession } from '../../src/app/modules/adminSession/adminSession.model';

const settings = (method: 'get' | 'patch', url: string, token: string) =>
  request(app)[method](`/api/v1/admin/settings${url}`).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('admin profile', () => {
  it('GET returns the admin, PATCH saves the name', async () => {
    await createAdmin();
    const { accessToken } = await loginAdmin();

    const me = await settings('get', '/profile', accessToken).expect(200);
    expect(me.body.data).toMatchObject({ name: 'Amanda', email: 'amanda@romu.test', role: 'owner' });
    expect(me.body.data.lastLoginAt).toEqual(expect.any(String));

    const saved = await settings('patch', '/profile', accessToken).send({ name: ' Amanda K. ' }).expect(200);
    expect(saved.body.data.name).toBe('Amanda K.');

    await settings('patch', '/profile', accessToken).send({}).expect(400);
    await settings('patch', '/profile', accessToken).send({ role: 'owner' }).expect(400);
  });

  it('changing the email needs the current password and a free address', async () => {
    await createAdmin();
    await createAdmin('taken@romu.test', { role: 'editor' });
    const { accessToken } = await loginAdmin();

    await settings('patch', '/profile', accessToken).send({ email: 'new@romu.test' }).expect(400);
    await settings('patch', '/profile', accessToken)
      .send({ email: 'new@romu.test', currentPassword: 'wrong-pass' })
      .expect(400);
    await settings('patch', '/profile', accessToken)
      .send({ email: 'taken@romu.test', currentPassword: ADMIN_PASSWORD })
      .expect(409);

    const ok = await settings('patch', '/profile', accessToken)
      .send({ email: 'New@Romu.test', currentPassword: ADMIN_PASSWORD })
      .expect(200);
    expect(ok.body.data.email).toBe('new@romu.test');
    await loginAdmin('new@romu.test');
  });
});

describe('PATCH /admin/settings/password', () => {
  it('keeps this browser signed in with a new token pair and signs out the others', async () => {
    await createAdmin();
    const here = await loginAdmin();
    const elsewhere = await loginAdmin();

    const res = await settings('patch', '/password', here.accessToken)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: 'newer-pass-2' })
      .expect(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    const cookie = refreshCookieOf(res)!;
    expect(cookie).not.toBe(here.cookie);

    // This session continues with the new cookie and token.
    await settings('get', '/profile', res.body.data.accessToken).expect(200);
    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', cookie).expect(200);

    // The other browser is signed out.
    await settings('get', '/profile', elsewhere.accessToken).expect(401);
    expect(await AdminSession.countDocuments({ revokedAt: null })).toBe(1);

    await loginAdmin('amanda@romu.test', false, 'newer-pass-2');
  });

  it('rejects a wrong current password, a short or unchanged new one', async () => {
    await createAdmin();
    const { accessToken } = await loginAdmin();

    await settings('patch', '/password', accessToken)
      .send({ currentPassword: 'wrong-pass', newPassword: 'newer-pass-2' })
      .expect(400);
    await settings('patch', '/password', accessToken)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: 'short' })
      .expect(400);
    await settings('patch', '/password', accessToken)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: ADMIN_PASSWORD })
      .expect(400);
    expect(await AdminSession.countDocuments({ revokedAt: null })).toBe(1);
  });
});

describe('GET /admin/settings/plans', () => {
  it('returns the static plans, read-only', async () => {
    await createAdmin();
    const { accessToken } = await loginAdmin();

    const res = await settings('get', '/plans', accessToken).expect(200);
    expect(res.body.data).toEqual({
      currency: 'EUR',
      trialDays: 7,
      editable: false,
      plans: [
        {
          plan: 'monthly', productId: 'romu_monthly', price: 7.99, period: 'month',
          apple: { productId: 'romu_monthly' },
          google: { productId: 'romu_monthly', basePlanId: 'monthly', freeTrialOfferId: 'free-trial-7d' },
        },
        {
          plan: 'yearly', productId: 'romu_yearly', price: 39.99, period: 'year', pricePerMonth: 3.33, savePercent: 58,
          apple: { productId: 'romu_yearly' },
          google: { productId: 'romu_yearly', basePlanId: 'yearly', freeTrialOfferId: 'free-trial-7d' },
        },
      ],
    });
  });

  it('needs an admin', async () => {
    await request(app).get('/api/v1/admin/settings/plans').expect(401);
  });
});
