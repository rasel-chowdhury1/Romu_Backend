import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser } from '../helpers/users';
import { createAdmin, studio } from '../helpers/admins';
import { appleStatus, appleTx, at, googlePurchase } from '../helpers/billing';
import app from '../../src/app';
import { User } from '../../src/app/modules/user/user.model';
import { UserDevice } from '../../src/app/modules/userDevice/userDevice.model';
import { Favorite } from '../../src/app/modules/favorite/favorite.model';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';
import { Payment } from '../../src/app/modules/payment/payment.model';
import { billingService } from '../../src/app/modules/billing/billing.service';
import { mapAppleState, mapGoogleState } from '../../src/app/modules/billing/billing.mapping';
import { applyStoreState } from '../../src/app/modules/billing/billing.sync';
import { AppleRenewal, AppleTransaction } from '../../src/app/modules/billing/apple.client';
import { GoogleSubscriptionPurchase } from '../../src/app/modules/billing/google.client';
import { adminUsersService } from '../../src/app/modules/adminUsers/adminUsers.service';
import { adminOverviewService } from '../../src/app/modules/adminOverview/adminOverview.service';
import { currentSubscriptionStages } from '../../src/app/modules/adminUsers/adminUsers.subscription';
import { ADMIN_USERS_SORTS } from '../../src/app/modules/adminUsers/adminUsers.constants';
import { seedTestUsers } from '../../scripts/seedTestUsers';
import { seedTestBilling } from '../../scripts/seedTestBilling';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const DAY = 86_400_000;
const ALL_STATUSES = 'subscribed,on_trial,cancels,expired,blocked';
type Id = Types.ObjectId;

// ---- Store state through the real billing path ------------------------------

const tokenOf = (userId: Id) => billingService.ensureAppAccountToken(String(userId));

// One Apple state: `tx` is the newest transaction, `seen` its history.
const apple = async (
  userId: Id,
  status: number,
  tx: Partial<AppleTransaction>,
  renewal: Partial<AppleRenewal> = {},
  seen: Partial<AppleTransaction>[] = [],
) => {
  const token = await tokenOf(userId);
  const full = appleTx({ ...tx, appAccountToken: token });
  const history = seen.map((t) => appleTx({ ...t, appAccountToken: token }));
  return applyStoreState(mapAppleState(appleStatus(status, full, renewal), [...history, full]), {
    kind: 'claim',
    userId: String(userId),
  });
};

const google = async (userId: Id, purchaseToken: string, purchase: GoogleSubscriptionPurchase) => {
  const token = await tokenOf(userId);
  const state = mapGoogleState(purchaseToken, { ...purchase, externalAccountIdentifiers: { obfuscatedExternalAccountId: token } });
  return applyStoreState(state!, { kind: 'claim', userId: String(userId) });
};

// A paid Apple monthly transaction for user `tag`, ending at `ends`.
const applePaid = (tag: string, ends: Date, extra: Partial<AppleTransaction> = {}): Partial<AppleTransaction> => ({
  transactionId: `${tag}-2`,
  originalTransactionId: `${tag}-1`,
  purchaseDate: new Date(ends.getTime() - 30 * DAY),
  originalPurchaseDate: new Date(ends.getTime() - 30 * DAY),
  expiresDate: ends,
  isFreeTrial: false,
  price: 9990,
  ...extra,
});

// A paid Google purchase for user `tag` (yearly or monthly), ending at `ends`.
const googlePaidFor = (
  tag: string,
  ends: Date,
  { plan = 'monthly', state = 'SUBSCRIPTION_STATE_ACTIVE', autoRenew = true }: { plan?: 'monthly' | 'yearly'; state?: string; autoRenew?: boolean } = {},
) =>
  googlePurchase({
    subscriptionState: state,
    startTime: at(-1).toISOString(),
    line: {
      productId: plan === 'yearly' ? 'romu_yearly' : 'romu_monthly',
      expiryTime: ends.toISOString(),
      autoRenewingPlan: {
        autoRenewEnabled: autoRenew,
        recurringPrice: { currencyCode: 'EUR', units: plan === 'yearly' ? '59' : '9', nanos: 990000000 },
      },
      offerDetails: { basePlanId: plan },
      offerPhase: { basePrice: {} },
      latestSuccessfulOrderId: `GPA.${tag}..0`,
    },
  });

const user = async (tag: string, extra: Record<string, unknown> = {}) => {
  const u = await createVerifiedUser(`${tag}@example.com`);
  if (Object.keys(extra).length) await User.updateOne({ _id: u._id }, extra);
  return u._id as Id;
};

// One user per status case. Expected: subscribed 2 (active, grace), on_trial 1,
// cancels 1, blocked 1, expired 5 (expired, refunded, none, sandbox, stale).
const buildAll = async () => {
  const ids: Record<string, Id> = {};

  ids.trial = await user('trial');
  await apple(ids.trial, 1, { transactionId: 'trial-1', originalTransactionId: 'trial-1' }); // free trial until at(7)

  ids.active = await user('active');
  await google(ids.active, 'G-active', googlePaidFor('active', at(29)));

  ids.grace = await user('grace');
  await apple(ids.grace, 4, applePaid('grace', at(-2)), { gracePeriodExpiresDate: at(10), isInBillingRetryPeriod: true });

  ids.cancels = await user('cancels');
  await google(ids.cancels, 'G-cancels', googlePaidFor('cancels', at(12), { state: 'SUBSCRIPTION_STATE_CANCELED', autoRenew: false }));

  ids.expired = await user('expired');
  await apple(ids.expired, 2, applePaid('expired', at(-3)), { autoRenew: false });

  ids.refunded = await user('refunded');
  await apple(ids.refunded, 5, applePaid('refunded', at(20), { revocationDate: at(0) }), { autoRenew: false });

  ids.none = await user('none');

  ids.sandbox = await user('sandbox');
  await apple(ids.sandbox, 1, applePaid('sandbox', at(25), { environment: 'sandbox' }));

  ids.blocked = await user('blocked', { status: 'blocked', blockedAt: new Date() });
  await google(ids.blocked, 'G-blocked', googlePaidFor('blocked', at(29), { plan: 'yearly' }));

  // `active` in the DB but the period ended: a store update was missed.
  ids.stale = await user('stale');
  await Subscription.create({
    userId: ids.stale,
    plan: 'monthly',
    store: 'apple',
    originalTransactionId: 'stale-1',
    status: 'active',
    autoRenew: true,
    currentPeriodEnd: new Date(Date.now() - DAY),
    startedAt: new Date(Date.now() - 31 * DAY),
    environment: 'production',
    productId: 'romu_monthly',
  });

  return ids;
};

const byId = <T extends { id: string }>(rows: T[]) => Object.fromEntries(rows.map((r) => [r.id, r]));

// ---- Status rule -------------------------------------------------------------

describe('M3 status rule', () => {
  it('maps every case to one Studio status, plan and current subscription', async () => {
    const ids = await buildAll();
    const { data } = await adminUsersService.listUsers({ limit: 100 });
    const rows = byId(data);
    const row = (k: string) => rows[String(ids[k])];

    expect(row('trial')).toMatchObject({
      subscriptionStatus: 'on_trial',
      plan: 'trial',
      currentSubscription: { store: 'apple', plan: 'monthly', status: 'trial', isLive: true, renewsAt: at(7) },
    });
    expect(row('trial').currentSubscription!.trial).toMatchObject({ days: 7, endsAt: at(7) });
    expect(row('trial').currentSubscription!.trial!.day).toBeGreaterThanOrEqual(1);

    expect(row('active')).toMatchObject({ subscriptionStatus: 'subscribed', plan: 'monthly' });
    expect(row('active').currentSubscription).toMatchObject({ store: 'google', status: 'active', renewsAt: at(29), endsAt: null, trial: null });

    expect(row('grace')).toMatchObject({ subscriptionStatus: 'subscribed', plan: 'monthly' });
    expect(row('grace').currentSubscription).toMatchObject({ status: 'grace_period', isLive: true, renewsAt: at(10) });

    expect(row('cancels')).toMatchObject({ subscriptionStatus: 'cancels', plan: 'monthly' });
    expect(row('cancels').currentSubscription).toMatchObject({ status: 'cancelled', autoRenew: false, renewsAt: null, endsAt: at(12) });

    expect(row('expired')).toMatchObject({ subscriptionStatus: 'expired', plan: 'monthly' });
    expect(row('expired').currentSubscription).toMatchObject({ status: 'expired', isLive: false, endsAt: at(-3) });

    expect(row('refunded')).toMatchObject({ subscriptionStatus: 'expired', plan: 'monthly' });
    expect(row('refunded').currentSubscription).toMatchObject({ status: 'refunded', isLive: false, renewsAt: null });

    expect(row('none')).toMatchObject({ subscriptionStatus: 'expired', plan: null, currentSubscription: null });
    // D2: sandbox purchases are invisible here.
    expect(row('sandbox')).toMatchObject({ subscriptionStatus: 'expired', plan: null, currentSubscription: null });

    // Blocked wins, but the subscription is still shown.
    expect(row('blocked')).toMatchObject({ status: 'blocked', subscriptionStatus: 'blocked', plan: 'yearly' });
    expect(row('blocked').currentSubscription).toMatchObject({ status: 'active', isLive: true });

    expect(row('stale')).toMatchObject({ subscriptionStatus: 'expired', plan: 'monthly' });
    expect(row('stale').currentSubscription).toMatchObject({ status: 'active', isLive: false, renewsAt: null });
  });

  it('picks the live subscription that ends last (#15: cancelled Apple monthly + new Google yearly)', async () => {
    const id = await user('fifteen');
    await apple(id, 1, applePaid('fifteen', at(6)), { autoRenew: false }); // cancelled, ends in ~6 days
    await google(id, 'G-fifteen', googlePaidFor('fifteen', at(365), { plan: 'yearly' }));
    expect(await Subscription.countDocuments({ userId: id })).toBe(2);

    const { data } = await adminUsersService.listUsers({});
    expect(data[0]).toMatchObject({
      subscriptionStatus: 'subscribed',
      plan: 'yearly',
      currentSubscription: { store: 'google', plan: 'yearly', status: 'active', renewsAt: at(365) },
    });

    // The D5 field and the current subscription agree.
    const detail = await adminUsersService.getUser(String(id));
    expect(detail.subscription).toMatchObject({ store: 'google', plan: 'yearly', currentPeriodEnd: at(365) });
    // First charge = the older Apple subscription's.
    expect(detail.firstPayment).toMatchObject({ store: 'apple', plan: 'monthly', grossCents: 999, currency: 'EUR' });
  });

  it('prefers a live subscription over a non-live one that ends later', async () => {
    const id = await user('mixed');
    await apple(id, 5, applePaid('mixed-old', at(300), { productId: 'romu_yearly', price: 59990 }), { autoRenew: false });
    await google(id, 'G-mixed', googlePaidFor('mixed', at(20)));

    const { data } = await adminUsersService.listUsers({});
    expect(data[0]).toMatchObject({ subscriptionStatus: 'subscribed', plan: 'monthly', currentSubscription: { store: 'google' } });
  });

  it('shows the latest ended subscription when none is live', async () => {
    const id = await user('ended');
    await apple(id, 2, applePaid('ended-a', at(-40)), { autoRenew: false });
    await apple(id, 2, applePaid('ended-b', at(-5), { productId: 'romu_yearly', price: 59990 }), { autoRenew: false });

    const { data } = await adminUsersService.listUsers({});
    expect(data[0]).toMatchObject({ subscriptionStatus: 'expired', plan: 'yearly', currentSubscription: { endsAt: at(-5) } });
  });
});

// ---- Counts + Overview -------------------------------------------------------

describe('GET /admin/users/counts and the Overview footer', () => {
  it('counts every user once, ignoring filters', async () => {
    await buildAll();
    const { call } = await studio();

    const res = await call('get', '/users/counts').expect(200);
    expect(res.body.data).toEqual({ total: 10, subscribed: 2, on_trial: 1, cancels: 1, expired: 5, blocked: 1 });
    await call('get', '/users/counts?status=blocked').expect(400);
  });

  it('adds trial / subscribed / cancels to the Overview users block (verified users only)', async () => {
    const ids = await buildAll();
    // An unverified user with a live trial is left out (D1).
    await User.updateOne({ _id: ids.trial }, { $unset: { emailVerifiedAt: 1 } });

    const { users } = await adminOverviewService.getOverview();
    expect(users.subscriptions).toEqual({ onTrial: 0, subscribed: 2, cancels: 1 });
  });
});

// ---- Filters, sorting, paging ------------------------------------------------

describe('GET /admin/users: M3 filters', () => {
  it('filters by subscriptionStatus (one or a list) and plan', async () => {
    const ids = await buildAll();
    const { call } = await studio();
    const emails = async (qs: string) => {
      const res = await call('get', `/users?${qs}&sort=email&limit=100`).expect(200);
      expect(res.body.meta.total).toBe(res.body.data.length);
      return res.body.data.map((u: { email: string }) => u.email.replace('@example.com', ''));
    };

    expect(await emails('subscriptionStatus=subscribed')).toEqual(['active', 'grace']);
    expect(await emails('subscriptionStatus=on_trial')).toEqual(['trial']);
    expect(await emails('subscriptionStatus=cancels')).toEqual(['cancels']);
    expect(await emails('subscriptionStatus=blocked')).toEqual(['blocked']);
    expect(await emails('subscriptionStatus=expired')).toEqual(['expired', 'none', 'refunded', 'sandbox', 'stale']);
    expect(await emails('subscriptionStatus=expired,%20cancels')).toEqual(['cancels', 'expired', 'none', 'refunded', 'sandbox', 'stale']);
    expect(await emails(`subscriptionStatus=${ALL_STATUSES}`)).toHaveLength(10);

    expect(await emails('plan=trial')).toEqual(['trial']);
    expect(await emails('plan=yearly')).toEqual(['blocked']);
    expect(await emails('plan=monthly')).toEqual(['active', 'cancels', 'expired', 'grace', 'refunded', 'stale']);

    // Combined with the account filters (every user here is named "Natasha").
    expect(await emails('plan=yearly&status=active')).toEqual([]);
    expect(await emails('plan=yearly&status=blocked')).toEqual(['blocked']);
    expect(await emails('subscriptionStatus=expired&searchTerm=sta')).toEqual(['stale']);
    await User.collection.updateOne({ _id: ids.none }, { $set: { createdAt: new Date('2020-01-01T00:00:00Z') } });
    expect(await emails('subscriptionStatus=expired&joined=year')).toEqual(['expired', 'refunded', 'sandbox', 'stale']);
  });

  it('pages a filtered list with the filtered total', async () => {
    await buildAll();
    const { call } = await studio();
    const p1 = await call('get', '/users?subscriptionStatus=expired&sort=email&limit=2&page=1').expect(200);
    expect(p1.body.meta).toEqual({ page: 1, limit: 2, total: 5, totalPage: 3 });
    const p3 = await call('get', '/users?subscriptionStatus=expired&sort=email&limit=2&page=3').expect(200);
    expect(p3.body.data.map((u: { email: string }) => u.email)).toEqual(['stale@example.com']);
  });

  it('filters joined in whole UTC days (30d, 90d, this year)', async () => {
    const now = new Date('2026-12-06T10:00:00Z');
    const created: Record<string, string> = {
      in30: '2026-11-07T00:00:00Z',
      out30: '2026-11-06T23:59:59Z',
      in90: '2026-09-08T00:00:00Z',
      out90: '2026-09-07T23:59:59Z',
      inyear: '2026-01-01T00:00:00Z',
      lastyear: '2025-12-31T23:59:59Z',
    };
    for (const [tag, iso] of Object.entries(created)) {
      const id = await user(tag);
      await User.collection.updateOne({ _id: id }, { $set: { createdAt: new Date(iso) } });
    }
    const tags = async (joined: '30d' | '90d' | 'year') =>
      (await adminUsersService.listUsers({ joined, sort: 'email' }, now)).data.map((u) => u.email.replace('@example.com', ''));

    expect(await tags('30d')).toEqual(['in30']);
    expect(await tags('90d')).toEqual(['in30', 'in90', 'out30']);
    expect(await tags('year')).toEqual(['in30', 'in90', 'inyear', 'out30', 'out90']);
  });

  it('sorts and pages the filtered path exactly like the unfiltered one (all 8 sorts)', async () => {
    const ids = await buildAll();
    // Ties on name and missing lastActiveAt, so the _id tie-break matters.
    const names = ['b', 'a', 'b', '', 'a', 'c', 'b', 'a', 'c', ''];
    const keys = Object.keys(ids);
    for (let i = 0; i < keys.length; i++) {
      await User.updateOne(
        { _id: ids[keys[i]] },
        { name: names[i], ...(i % 3 ? { lastActiveAt: new Date(Date.UTC(2026, 10, 1 + (i % 4))) } : {}) },
      );
    }

    for (const sort of ADMIN_USERS_SORTS) {
      for (const page of [1, 2, 3, 4]) {
        const plain = await adminUsersService.listUsers({ sort, limit: 3, page });
        const filtered = await adminUsersService.listUsers({ sort, limit: 3, page, subscriptionStatus: ALL_STATUSES });
        expect(filtered.data.map((u) => u.id)).toEqual(plain.data.map((u) => u.id));
        expect(filtered.meta).toEqual(plain.meta);
      }
    }
  });
});

// ---- Validation + secrets ----------------------------------------------------

describe('GET /admin/users: M3 query validation', () => {
  it('rejects unknown or malformed filter values (400)', async () => {
    const { call } = await studio();
    for (const qs of [
      'plan=free',
      'plan=monthly&plan=yearly',
      'plan[$ne]=x',
      'subscriptionStatus=active',
      'subscriptionStatus=expired,',
      'subscriptionStatus=expired,expired',
      'subscriptionStatus=',
      'subscriptionStatus[$in]=expired',
      `subscriptionStatus=${ALL_STATUSES},blocked`,
      'joined=7d',
      'joined=30d&joined=90d',
      'currentSubscription=x',
      'limit=101',
    ]) {
      await call('get', `/users?${qs}`).expect(400);
    }
    await call('get', '/users/counts?x=1').expect(400);
    await request(app).get('/api/v1/admin/users/counts').expect(401);
  });

  it('never exposes store ids, tokens or the environment', async () => {
    const ids = await buildAll();
    await UserDevice.create({ userId: ids.active, platform: 'ios', model: 'iPhone 16', pushToken: 'push-secret-token' });
    const { call } = await studio();

    const list = JSON.stringify((await call('get', '/users?limit=100').expect(200)).body);
    const detail = JSON.stringify((await call('get', `/users/${ids.active}`).expect(200)).body);
    for (const body of [list, detail]) {
      for (const secret of ['originalTransactionId', 'G-active', 'appAccountToken', 'environment', 'pushToken', 'push-secret-token', 'password']) {
        expect(body).not.toContain(secret);
      }
    }
  });
});

// ---- Detail ------------------------------------------------------------------

describe('GET /admin/users/:id (M3)', () => {
  it('adds first charge, favourites, last device and the sandbox badge', async () => {
    const id = await user('detail');
    const sandbox = await Subscription.create({
      userId: id,
      plan: 'monthly',
      store: 'apple',
      originalTransactionId: 'sbx-1',
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 10 * DAY),
      startedAt: new Date(Date.now() - 100 * DAY),
      environment: 'sandbox',
    });
    const prod = await Subscription.create({
      userId: id,
      plan: 'yearly',
      store: 'google',
      originalTransactionId: 'prod-1',
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 200 * DAY),
      startedAt: new Date(Date.now() - 90 * DAY),
      environment: 'production',
      productId: 'romu_yearly',
    });
    const pay = (
      sub: typeof prod,
      tx: string,
      type: 'new' | 'renewal' | 'refund',
      daysAgo: number,
      grossCents: number,
      environment: 'production' | 'sandbox' = 'production',
    ) =>
      Payment.create({
        subscriptionId: sub._id,
        userId: id,
        store: sub.store,
        storeTransactionId: tx,
        type,
        plan: sub.plan,
        grossCents,
        storeFeeCents: 0,
        netCents: grossCents,
        currency: 'EUR',
        occurredAt: new Date(Date.now() - daysAgo * DAY),
        environment,
      });
    await pay(sandbox, 'p-sbx', 'new', 100, 999, 'sandbox'); // ignored (D2)
    await pay(prod, 'p-ref', 'refund', 95, -5999); // ignored (refund)
    await pay(prod, 'p-new', 'new', 90, 5999);
    await pay(prod, 'p-ren', 'renewal', 10, 5999);

    await Favorite.create([
      { userId: id, practiceId: new Types.ObjectId() },
      { userId: id, practiceId: new Types.ObjectId() },
    ]);
    await UserDevice.create([
      { userId: id, platform: 'android', model: 'Pixel 8', appVersion: '1.0.0', lastSeenAt: new Date(Date.now() - 5 * DAY) },
      { userId: id, platform: 'ios', model: 'iPhone 16', osVersion: '19.1', appVersion: '1.2.0', pushToken: 'tok', lastSeenAt: new Date(Date.now() - DAY) },
    ]);
    const { call } = await studio();

    const { data } = (await call('get', `/users/${id}`).expect(200)).body;
    expect(data).toMatchObject({
      subscriptionStatus: 'subscribed',
      plan: 'yearly',
      currentSubscription: {
        store: 'google',
        productId: 'romu_yearly',
        startedAt: prod.startedAt.toISOString(),
        cancelledAt: null,
        manageUrl: expect.stringContaining('play.google.com'),
      },
      subscription: { store: 'google', plan: 'yearly' },
      firstPayment: { grossCents: 5999, currency: 'EUR', store: 'google', plan: 'yearly' },
      favouritesCount: 2,
      lastDevice: { platform: 'ios', model: 'iPhone 16', osVersion: '19.1', appVersion: '1.2.0' },
      hasSandboxSubscription: true,
    });
    expect(new Date(data.firstPayment.occurredAt).getTime()).toBeCloseTo(Date.now() - 90 * DAY, -4);
    // List rows don't carry the detail-only fields.
    const row = (await call('get', '/users').expect(200)).body.data[0];
    expect(row.currentSubscription).not.toHaveProperty('manageUrl');
  });

  it('returns nulls / zero / false for a user with nothing', async () => {
    const id = await user('empty');
    const { call } = await studio();
    const { data } = (await call('get', `/users/${id}`).expect(200)).body;
    expect(data).toMatchObject({
      subscriptionStatus: 'expired',
      plan: null,
      currentSubscription: null,
      subscription: null,
      firstPayment: null,
      favouritesCount: 0,
      lastDevice: null,
      hasSandboxSubscription: false,
    });
  });

  it('keeps /counts and /:id apart', async () => {
    const { call } = await studio();
    await call('get', '/users/counts').expect(200);
    await call('get', '/users/count').expect(400); // not an ObjectId
  });
});

// ---- Indexes -----------------------------------------------------------------

describe('M3 query plans', () => {
  it('serves the subscription lookup and the first-charge query from indexes', async () => {
    const id = await user('plan');
    await google(id, 'G-plan', googlePaidFor('plan', at(29)));

    const lookup = await User.aggregate([{ $match: { _id: id } }, { $project: { status: 1 } }, ...currentSubscriptionStages(new Date())])
      .explain('executionStats');
    expect(JSON.stringify(lookup)).toContain('userId_1_status_1');

    const first = await Payment.find({ userId: id, environment: 'production', type: { $ne: 'refund' } })
      .sort({ occurredAt: 1 })
      .limit(1)
      .explain('queryPlanner');
    expect(JSON.stringify(first)).toContain('userId_1_occurredAt_1');
  });
});

// ---- The dev TEST data (numbers for the 5b check) ---------------------------

describe('seed:test-users + seed:test-billing', () => {
  it('gives the documented counts, filters and #15 / #14 details', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const table = jest.spyOn(console, 'table').mockImplementation(() => undefined);
    try {
      await createAdmin('owner@romu.test');
      await seedTestUsers.seed();
      await seedTestBilling.seed();
    } finally {
      log.mockRestore();
      table.mockRestore();
    }
    expect(await Subscription.countDocuments()).toBe(15);

    // 25 users here; the dev DB has 24 (#25 was deleted in step 1), so expired is 10 there.
    expect(await adminUsersService.countUsers()).toEqual({
      total: 25,
      subscribed: 8,
      on_trial: 2,
      cancels: 1,
      expired: 11,
      blocked: 3,
    });

    const numbers = async (q: Parameters<typeof adminUsersService.listUsers>[0]) =>
      (await adminUsersService.listUsers({ ...q, sort: 'email', limit: 100 })).data.map((u) => Number(u.email.slice(9, 11)));
    expect(await numbers({ subscriptionStatus: 'subscribed' })).toEqual([3, 5, 6, 8, 9, 15, 16, 17]);
    expect(await numbers({ subscriptionStatus: 'on_trial' })).toEqual([1, 2]);
    expect(await numbers({ subscriptionStatus: 'cancels' })).toEqual([10]);
    expect(await numbers({ subscriptionStatus: 'blocked' })).toEqual([4, 11, 19]);
    expect(await numbers({ subscriptionStatus: 'expired' })).toEqual([7, 12, 13, 14, 18, 20, 21, 22, 23, 24, 25]);
    expect(await numbers({ plan: 'trial' })).toEqual([1, 2]);
    expect(await numbers({ plan: 'monthly' })).toEqual([3, 5, 9, 10, 12, 13, 16]);
    expect(await numbers({ plan: 'yearly' })).toEqual([6, 8, 15, 17]);
    expect(await numbers({ joined: '30d' })).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const { users } = await adminOverviewService.getOverview();
    expect(users.subscriptions).toEqual({ onTrial: 2, subscribed: 8, cancels: 1 });

    const idOf = async (n: number) => String((await User.findOne({ email: `test.user${n}@example.com` }))!._id);
    const u15 = await adminUsersService.getUser(await idOf(15));
    expect(u15).toMatchObject({
      subscriptionStatus: 'subscribed',
      plan: 'yearly',
      currentSubscription: { store: 'google', plan: 'yearly' },
      firstPayment: { store: 'apple', plan: 'monthly' },
    });
    const u14 = await adminUsersService.getUser(await idOf(14));
    expect(u14).toMatchObject({ subscriptionStatus: 'expired', currentSubscription: null, hasSandboxSubscription: true });
  });
});
