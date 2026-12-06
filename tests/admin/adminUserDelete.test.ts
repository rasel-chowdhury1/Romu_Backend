import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import { studio } from '../helpers/admins';
import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { User } from '../../src/app/modules/user/user.model';
import { Favorite } from '../../src/app/modules/favorite/favorite.model';
import { AuthSession } from '../../src/app/modules/authSession/authSession.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';
import { Payment } from '../../src/app/modules/payment/payment.model';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const DAY = 86_400_000;
const MISSING_ID = '64b7f0000000000000000000';

const appUser = async (email = 'natasha@example.com') => {
  const user = await createVerifiedUser(email);
  const { accessToken } = await authServices.login({ email, password: PASSWORD });
  return { user, accessToken };
};

const giveSubscription = (
  userId: Types.ObjectId,
  overrides: Partial<{ environment: 'production' | 'sandbox'; autoRenew: boolean; status: string; tag: string; ends: Date }> = {},
) => {
  const { environment = 'production', autoRenew = true, status = 'active', tag = 'a', ends } = overrides;
  return Subscription.create({
    userId,
    plan: 'yearly',
    store: 'google',
    originalTransactionId: `orig-${tag}`,
    status,
    autoRenew,
    currentPeriodEnd: ends ?? new Date(Date.now() + 30 * DAY),
    startedAt: new Date(Date.now() - DAY),
    environment,
    productId: 'romu.yearly',
  });
};

describe('GET /admin/users/:id', () => {
  it('returns the allow-listed row plus the live production subscription', async () => {
    const { user } = await appUser();
    const { call } = await studio();

    const none = await call('get', `/users/${user._id}`).expect(200);
    expect(none.body.data).toMatchObject({ id: String(user._id), email: 'natasha@example.com', subscription: null });
    expect(JSON.stringify(none.body)).not.toMatch(/password|appAccountToken|socialAccounts/);

    const sub = await giveSubscription(user._id);
    const res = await call('get', `/users/${user._id}`).expect(200);
    expect(res.body.data.subscription).toEqual({
      store: 'google',
      plan: 'yearly',
      status: 'active',
      autoRenew: true,
      renewsAt: sub.currentPeriodEnd.toISOString(),
      currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
      trialEndsAt: null,
      manageUrl: expect.stringContaining('play.google.com'),
    });
  });

  it('ignores sandbox and ended subscriptions (D2)', async () => {
    const { user } = await appUser();
    await giveSubscription(user._id, { environment: 'sandbox', tag: 'sandbox' });
    await giveSubscription(user._id, { tag: 'old', status: 'expired', ends: new Date(Date.now() - DAY) });
    const { call } = await studio();

    const res = await call('get', `/users/${user._id}`).expect(200);
    expect(res.body.data.subscription).toBeNull();
  });

  it('validates the id, 404 for unknown users, admins only', async () => {
    const { accessToken } = await appUser();
    const { call } = await studio();
    await call('get', '/users/not-an-id').expect(400);
    await call('get', `/users/${MISSING_ID}`).expect(404);
    await request(app).get(`/api/v1/admin/users/${MISSING_ID}`).set('Authorization', `Bearer ${accessToken}`).expect(401);
  });
});

describe('DELETE /admin/users/:id (M7)', () => {
  it('runs the account cascade, signs the user out and audits with a name snapshot (no email)', async () => {
    const { user, accessToken } = await appUser();
    const other = await createVerifiedUser('jonas@example.com');
    await Favorite.create({ userId: user._id, practiceId: new Types.ObjectId() });
    const sub = await giveSubscription(user._id, { autoRenew: false, status: 'cancelled' });
    await Payment.create({
      subscriptionId: sub._id,
      userId: user._id,
      customerEmail: 'natasha@example.com',
      store: 'google',
      storeTransactionId: 'txn-1',
      type: 'new',
      plan: 'yearly',
      grossCents: 5999,
      storeFeeCents: 900,
      netCents: 5099,
      currency: 'EUR',
      occurredAt: new Date(),
    });
    const { admin, call } = await studio();

    const res = await call('delete', `/users/${user._id}`).expect(200);
    // Cancelled (auto-renew off): nothing keeps charging, but it's still reported.
    expect(res.body.data).toMatchObject({ id: String(user._id), subscription: { autoRenew: false, renewsAt: null } });

    expect(await User.exists({ _id: user._id })).toBeNull();
    expect(await User.exists({ _id: other._id })).not.toBeNull();
    expect(await Favorite.countDocuments({ userId: user._id })).toBe(0);
    expect(await AuthSession.countDocuments({ userId: user._id })).toBe(0);
    expect((await Subscription.findById(sub._id))!.userId).toBeNull();
    expect((await Payment.findOne({ storeTransactionId: 'txn-1' }))!.userId).toBeNull();
    await request(app).get('/api/v1/app/profile').set('Authorization', `Bearer ${accessToken}`).expect(401);

    const logs = await AuditLog.find().lean();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'user_deleted',
      entityType: 'user',
      entityId: user._id,
      adminId: admin._id,
      changes: { name: 'Natasha' },
    });
    expect(JSON.stringify(logs)).not.toContain('natasha@example.com');

    await call('delete', `/users/${user._id}`).expect(404);
  });

  it('allows deleting a user with a renewing production subscription and reports it (D5)', async () => {
    const { user } = await appUser();
    const sub = await giveSubscription(user._id);
    const { call } = await studio();

    const res = await call('delete', `/users/${user._id}`).expect(200);
    expect(res.body.data.subscription).toMatchObject({
      store: 'google',
      plan: 'yearly',
      autoRenew: true,
      renewsAt: sub.currentPeriodEnd.toISOString(),
    });
    expect(await User.exists({ _id: user._id })).toBeNull();
  });

  it('does not report a sandbox subscription', async () => {
    const { user } = await appUser();
    await giveSubscription(user._id, { environment: 'sandbox' });
    const { call } = await studio();

    const res = await call('delete', `/users/${user._id}`).expect(200);
    expect(res.body.data.subscription).toBeNull();
  });

  it('validates the id, 404 for unknown users, admins only, nothing audited on failure', async () => {
    const { user, accessToken } = await appUser();
    const { call } = await studio();
    await call('delete', '/users/not-an-id').expect(400);
    await call('delete', `/users/${MISSING_ID}`).expect(404);
    await request(app).delete(`/api/v1/admin/users/${user._id}`).set('Authorization', `Bearer ${accessToken}`).expect(401);
    await request(app).delete(`/api/v1/admin/users/${user._id}`).expect(401);
    expect(await User.exists({ _id: user._id })).not.toBeNull();
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});
