import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import { applePaidMonth, appleStatus, appleTx, at, DAY, googlePaid, googlePurchase, T0 } from '../helpers/billing';

jest.mock('../../src/app/modules/billing/apple.client', () => ({
  appleClient: {
    verifyTransaction: jest.fn(),
    verifyRenewalInfo: jest.fn(),
    verifyNotification: jest.fn(),
    getSubscriptionStatuses: jest.fn(),
    getTransactionHistory: jest.fn().mockResolvedValue([]),
  },
}));
jest.mock('../../src/app/modules/billing/google.client', () => ({
  googleClient: {
    packageName: () => 'app.romu.android',
    getSubscription: jest.fn(),
    acknowledge: jest.fn().mockResolvedValue(undefined),
    listVoidedPurchases: jest.fn().mockResolvedValue([]),
    verifyPushToken: jest.fn(),
  },
}));

import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { appleClient } from '../../src/app/modules/billing/apple.client';
import { googleClient } from '../../src/app/modules/billing/google.client';
import { StoreVerificationError } from '../../src/app/modules/billing/billing.errors';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';
import { subscriptionService } from '../../src/app/modules/subscription/subscription.service';
import { Payment } from '../../src/app/modules/payment/payment.model';
import { adminEarningsService } from '../../src/app/modules/adminEarnings/adminEarnings.service';
import { User } from '../../src/app/modules/user/user.model';
import { appleMilliunitsToMinor, googleMoneyToMinor, splitStoreFee, toCountryCode } from '../../src/app/modules/billing/money';

const apple = appleClient as jest.Mocked<typeof appleClient>;
const google = googleClient as jest.Mocked<typeof googleClient>;

let token: string;
let accountToken: string;

const signIn = async (email: string) => {
  await createVerifiedUser(email);
  const access = (await authServices.login({ email, password: PASSWORD })).accessToken;
  const cfg = await request(app).get('/api/v1/app/billing/config').set('Authorization', `Bearer ${access}`).expect(200);
  return { access, accountToken: cfg.body.data.appAccountToken as string };
};

const post = (url: string, body: object, bearer = token) =>
  request(app).post(`/api/v1/app/billing${url}`).set('Authorization', `Bearer ${bearer}`).send(body);

// The app sends the JWS; the mocked verifier "decodes" it to `tx` and the
// mocked App Store Server API reports `statusItem`.
const appleVerify = (tx: ReturnType<typeof appleTx>, statusItem = appleStatus(1, tx), bearer = token) => {
  apple.verifyTransaction.mockResolvedValueOnce(tx);
  apple.getSubscriptionStatuses.mockResolvedValueOnce([statusItem]);
  return post('/verify', { store: 'apple', signedTransaction: 'header.payload.signature-jws' }, bearer);
};

const subscription = () => Subscription.findOne({ originalTransactionId: '2000000000000001' }).lean();

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
beforeEach(async () => {
  jest.clearAllMocks();
  ({ access: token, accountToken } = await signIn('natasha@example.com'));
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('money', () => {
  it('converts store prices to minor units and estimates the fee', () => {
    expect(appleMilliunitsToMinor(9990, 'EUR')).toBe(999);
    expect(appleMilliunitsToMinor(1200000, 'JPY')).toBe(1200);
    expect(googleMoneyToMinor({ units: '59', nanos: 990000000 }, 'EUR')).toBe(5999);
    expect(splitStoreFee(999)).toEqual({ grossCents: 999, storeFeeCents: 150, netCents: 849 });
    expect(splitStoreFee(-999)).toEqual({ grossCents: -999, storeFeeCents: -150, netCents: -849 });
    expect([toCountryCode('LTU'), toCountryCode('lt'), toCountryCode('XXX'), toCountryCode(null)]).toEqual(['LT', 'LT', undefined, undefined]);
  });
});

describe('POST /app/billing/verify (Apple)', () => {
  it('trial start: status trial, no payment, premium, "Day 1 of 7"', async () => {
    const tx = appleTx({ appAccountToken: accountToken });
    const res = await appleVerify(tx).expect(200);

    expect(res.body.data.subscription).toMatchObject({
      plan: 'monthly',
      status: 'trial',
      store: 'apple',
      isActive: true,
      autoRenew: true,
      trial: { days: 7, endsAt: at(7).toISOString() },
    });
    expect(await Payment.countDocuments()).toBe(0);
    expect(await subscription()).toMatchObject({ environment: 'production', appAccountToken: accountToken, productId: 'romu_monthly' });

    const user = await User.findOne({ email: 'natasha@example.com' });
    // Day N follows the calendar in the user's timezone.
    const summary = await subscriptionService.getActiveSummary(user!._id, new Date(T0.getTime() + 4 * DAY));
    expect(summary).toMatchObject({ trial: { day: 5, days: 7 } });
  });

  it('a trial with auto-renew off stays `trial` (still counted as on trial)', async () => {
    const tx = appleTx({ appAccountToken: accountToken });
    await appleVerify(tx, appleStatus(1, tx, { autoRenew: false })).expect(200);
    expect(await subscription()).toMatchObject({ status: 'trial', autoRenew: false, cancelledAt: expect.any(Date) });
  });

  it('conversion to paid writes a `new` payment, the next month a `renewal`', async () => {
    await appleVerify(appleTx({ appAccountToken: accountToken })).expect(200);

    const month1 = applePaidMonth(1, { appAccountToken: accountToken });
    await appleVerify(month1).expect(200);
    const month2 = applePaidMonth(2, { appAccountToken: accountToken });
    await appleVerify(month2).expect(200);

    const payments = await Payment.find().sort({ occurredAt: 1 }).lean();
    expect(payments.map((p) => [p.type, p.storeTransactionId, p.grossCents, p.storeFeeCents, p.netCents, p.currency, p.country])).toEqual([
      ['new', month1.transactionId, 999, 150, 849, 'EUR', 'LT'],
      ['renewal', month2.transactionId, 999, 150, 849, 'EUR', 'LT'],
    ]);
    expect(payments[0]).toMatchObject({ customerEmail: 'natasha@example.com', environment: 'production', plan: 'monthly' });
    expect(await subscription()).toMatchObject({ status: 'active', trialEndsAt: at(7) });

    // Replaying the same purchase adds nothing.
    await appleVerify(month2).expect(200);
    expect(await Payment.countDocuments()).toBe(2);
  });

  it('cancel then expire: `cancelled` keeps premium until the period ends', async () => {
    const paid = applePaidMonth(1, { appAccountToken: accountToken, expiresDate: new Date(Date.now() + 10 * DAY) });
    const res = await appleVerify(paid, appleStatus(1, paid, { autoRenew: false })).expect(200);
    expect(res.body.data.subscription).toMatchObject({ status: 'cancelled', isActive: true, renewsAt: null, endsAt: paid.expiresDate!.toISOString() });
    const cancelledAt = (await subscription())!.cancelledAt;
    expect(cancelledAt).toBeInstanceOf(Date);

    const ended = { ...paid, expiresDate: new Date(Date.now() - DAY) };
    const after = await appleVerify(ended, appleStatus(2, ended, { autoRenew: false })).expect(200);
    expect(after.body.data.subscription).toMatchObject({ status: 'expired', isActive: false });
    expect((await subscription())!.cancelledAt).toEqual(cancelledAt);
  });

  it('billing grace period keeps access until the grace end', async () => {
    const paid = applePaidMonth(1, { appAccountToken: accountToken, expiresDate: new Date(Date.now() - DAY) });
    const graceEnd = new Date(Date.now() + 6 * DAY);
    const res = await appleVerify(paid, appleStatus(4, paid, { gracePeriodExpiresDate: graceEnd, isInBillingRetryPeriod: true })).expect(200);
    expect(res.body.data.subscription).toMatchObject({ status: 'grace_period', isActive: true, currentPeriodEnd: graceEnd.toISOString() });
  });

  it('refund: status refunded and a negative payment mirroring the charge', async () => {
    const paid = applePaidMonth(1, { appAccountToken: accountToken });
    await appleVerify(paid).expect(200);

    const refunded = { ...paid, revocationDate: at(12) };
    await appleVerify(refunded, appleStatus(5, refunded)).expect(200);

    expect(await subscription()).toMatchObject({ status: 'refunded' });
    const refund = await Payment.findOne({ type: 'refund' }).lean();
    expect(refund).toMatchObject({
      storeTransactionId: `${paid.transactionId}:refund`,
      grossCents: -999,
      storeFeeCents: -150,
      netCents: -849,
      occurredAt: at(12),
    });
  });

  it("rejects a purchase made from another user's account, or without our token", async () => {
    const other = await signIn('jonas@example.com');

    const res = await appleVerify(appleTx({ appAccountToken: other.accountToken })).expect(409);
    expect(res.body.message).toMatch(/another Romù account/);
    await appleVerify(appleTx({ appAccountToken: null })).expect(409);
    expect(await Subscription.countDocuments()).toBe(0);
  });

  it('rejects invalid signatures, wrong bundle ids and unknown products', async () => {
    apple.verifyTransaction.mockRejectedValueOnce(new StoreVerificationError('Apple signature verification failed (INVALID_APP_IDENTIFIER)'));
    const bad = await post('/verify', { store: 'apple', signedTransaction: 'forged.jws.value-xxxxxxxx' }).expect(400);
    expect(bad.body.message).toMatch(/couldn't verify/);

    await appleVerify(appleTx({ appAccountToken: accountToken, productId: 'com.other.app.gold' })).expect(400);
    expect(await Subscription.countDocuments()).toBe(0);

    await post('/verify', { store: 'apple' }).expect(400);
  });

  it('sandbox purchases unlock premium but never count as earnings', async () => {
    const paid = applePaidMonth(1, { appAccountToken: accountToken, environment: 'sandbox' });
    const res = await appleVerify(paid).expect(200);
    expect(res.body.data.subscription).toMatchObject({ isActive: true, environment: 'sandbox' });
    expect(await Payment.findOne().lean()).toMatchObject({ environment: 'sandbox', grossCents: 999 });

    const other = await signIn('prod@example.com');
    const prod = applePaidMonth(1, {
      transactionId: '3000000000000002',
      originalTransactionId: '3000000000000001',
      appAccountToken: other.accountToken,
    });
    await appleVerify(prod, appleStatus(1, prod), other.access).expect(200);

    // The Studio earnings summary (M5) for the month of the production charge.
    const charge = await Payment.findOne({ environment: 'production' }).lean();
    const month = charge!.occurredAt.toISOString().slice(0, 7);
    const { eur, otherCurrencies } = await adminEarningsService.getSummary({ month }, new Date('2100-01-01T00:00:00Z'));
    expect(eur.current).toMatchObject({
      grossCents: 999,
      storeFeeCents: 150,
      netCents: 849,
      payments: 1,
      refunds: { count: 0, grossCents: 0 },
    });
    expect(otherCurrencies).toEqual([]);
  });
});

describe('POST /app/billing/verify (Google)', () => {
  const googleVerify = (purchase = googlePurchase(), body: object = {}) => {
    google.getSubscription.mockResolvedValueOnce(purchase);
    return post('/verify', { store: 'google', purchaseToken: 'google-purchase-token-1', ...body });
  };

  it('trial start, then acknowledged; conversion writes the first payment', async () => {
    const ids = { obfuscatedExternalAccountId: accountToken };
    const res = await googleVerify(
      googlePurchase({ externalAccountIdentifiers: ids, acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' }),
      { productId: 'romu_monthly' },
    ).expect(200);
    expect(res.body.data.subscription).toMatchObject({ status: 'trial', store: 'google', isActive: true });
    expect(google.acknowledge).toHaveBeenCalledWith('romu_monthly', 'google-purchase-token-1');
    expect(await Payment.countDocuments()).toBe(0);

    await googleVerify(googlePaid(1, { externalAccountIdentifiers: ids })).expect(200);
    expect(await Payment.findOne().lean()).toMatchObject({
      type: 'new',
      storeTransactionId: 'GPA.3300-0000-0000-00001..0',
      grossCents: 999,
      country: 'LT',
    });
  });

  it('pending purchases are not stored (202); test purchases are sandbox', async () => {
    const ids = { obfuscatedExternalAccountId: accountToken };
    await googleVerify(googlePurchase({ externalAccountIdentifiers: ids, subscriptionState: 'SUBSCRIPTION_STATE_PENDING' })).expect(202);
    expect(await Subscription.countDocuments()).toBe(0);

    await googleVerify(googlePurchase({ externalAccountIdentifiers: ids, testPurchase: {} })).expect(200);
    expect(await Subscription.findOne().lean()).toMatchObject({ environment: 'sandbox' });
  });

  it("rejects another user's token, a wrong product and tokens Google doesn't know", async () => {
    const other = await signIn('jonas@example.com');
    await googleVerify(googlePurchase({ externalAccountIdentifiers: { obfuscatedExternalAccountId: other.accountToken } })).expect(409);
    await googleVerify(googlePurchase({ externalAccountIdentifiers: { obfuscatedExternalAccountId: accountToken } }), { productId: 'romu_yearly' }).expect(400);

    google.getSubscription.mockRejectedValueOnce(new StoreVerificationError('Google Play does not recognise this purchase for our app'));
    await post('/verify', { store: 'google', purchaseToken: 'token-for-another-package' }).expect(400);
    expect(await Subscription.countDocuments()).toBe(0);
  });
});

describe('POST /app/billing/restore', () => {
  it('Apple: re-reads status and history, backfills missed renewals, links orphaned purchases', async () => {
    // A purchase whose account was deleted: its token belongs to nobody now.
    const orphanToken = '7d9c3d0e-4a8e-4bde-9b3a-2f0f3a1c9b11';
    const month1 = applePaidMonth(1, { appAccountToken: orphanToken });
    const month2 = applePaidMonth(2, { appAccountToken: orphanToken });

    apple.verifyTransaction.mockResolvedValueOnce(month2);
    apple.getTransactionHistory.mockResolvedValueOnce([appleTx({ appAccountToken: orphanToken }), month1, month2]);
    apple.getSubscriptionStatuses.mockResolvedValueOnce([appleStatus(1, month2)]);

    const res = await post('/restore', { store: 'apple', signedTransactions: ['header.payload.signature-jws'] }).expect(200);
    expect(res.body.data).toMatchObject({ restored: 1, skipped: [], subscription: { status: 'active', isActive: true } });

    const user = await User.findOne({ email: 'natasha@example.com' });
    expect(String((await subscription())!.userId)).toBe(String(user!._id));
    expect((await Payment.find().sort({ occurredAt: 1 }).lean()).map((p) => p.type)).toEqual(['new', 'renewal']);
  });

  it("Apple: skips a subscription that belongs to another live account", async () => {
    const other = await signIn('jonas@example.com');
    const theirs = applePaidMonth(1, { appAccountToken: other.accountToken });
    apple.verifyTransaction.mockResolvedValueOnce(theirs);
    apple.getSubscriptionStatuses.mockResolvedValueOnce([appleStatus(1, theirs)]);

    const res = await post('/restore', { store: 'apple', signedTransactions: ['header.payload.signature-jws'] }).expect(200);
    expect(res.body.data).toMatchObject({ restored: 0, skipped: [{ id: '2000000000000001', reason: 'other_account' }], subscription: null });
  });

  it('Google: re-reads known and sent tokens', async () => {
    const ids = { obfuscatedExternalAccountId: accountToken };
    google.getSubscription.mockResolvedValueOnce(googlePaid(1, { externalAccountIdentifiers: ids }));
    google.getSubscription.mockRejectedValueOnce(new StoreVerificationError('unknown'));

    const res = await post('/restore', { store: 'google', purchaseTokens: ['google-purchase-token-1', 'stale-token-123'] }).expect(200);
    expect(res.body.data).toMatchObject({ restored: 1, skipped: [{ id: 'stale-token-123', reason: 'not_found' }] });
    expect(res.body.data.subscription).toMatchObject({ status: 'active', store: 'google' });
  });
});

describe('screens and account deletion', () => {
  it('GET /app/billing/subscription and the profile show plan, status, store and dates', async () => {
    const paid = applePaidMonth(1, { appAccountToken: accountToken, expiresDate: new Date(Date.now() + 20 * DAY) });
    await appleVerify(paid).expect(200);

    const res = await request(app).get('/api/v1/app/billing/subscription').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.data.subscription).toMatchObject({
      plan: 'monthly',
      status: 'active',
      store: 'apple',
      startedAt: T0.toISOString(),
      renewsAt: paid.expiresDate!.toISOString(),
      endsAt: null,
      trial: null,
      price: { amountCents: 999, currency: 'EUR', period: 'month' },
      manageUrl: 'https://apps.apple.com/account/subscriptions',
    });

    const profile = await request(app).get('/api/v1/app/profile').set('Authorization', `Bearer ${token}`).expect(200);
    expect(profile.body.data.subscription).toMatchObject({ status: 'active', renewsAt: paid.expiresDate!.toISOString() });
  });

  it('deleting the account keeps the subscription and payments (userId null) and warns about the store', async () => {
    const paid = applePaidMonth(1, { appAccountToken: accountToken, expiresDate: new Date(Date.now() + 20 * DAY) });
    await appleVerify(paid).expect(200);

    const res = await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirm: 'DELETE' })
      .expect(200);
    expect(res.body.data).toMatchObject({
      subscription: { store: 'apple', plan: 'monthly' },
      warning: expect.stringMatching(/does not cancel it: cancel it in the App Store/),
    });
    expect(await subscription()).toMatchObject({ userId: null, status: 'active' });
    expect(await Payment.findOne().lean()).toMatchObject({ userId: null, customerEmail: 'natasha@example.com' });
  });

  it('no warning without a renewing subscription', async () => {
    const res = await request(app).delete('/api/v1/users/me').set('Authorization', `Bearer ${token}`).send({ confirm: 'DELETE' }).expect(200);
    expect(res.body.data).toEqual({ subscription: null, warning: null });
  });
});
