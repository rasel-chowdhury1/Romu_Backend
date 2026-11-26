import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import { applePaidMonth, appleStatus, appleTx, at, DAY, googlePaid, googlePurchase } from '../helpers/billing';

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
    verifyPushToken: jest.fn().mockResolvedValue(undefined),
  },
}));

import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { appleClient, AppleSubscriptionStatus, AppleTransaction } from '../../src/app/modules/billing/apple.client';
import { googleClient, GoogleSubscriptionPurchase } from '../../src/app/modules/billing/google.client';
import { StoreApiError, StoreVerificationError } from '../../src/app/modules/billing/billing.errors';
import { storeNotificationService } from '../../src/app/modules/storeNotification/storeNotification.service';
import { StoreNotification } from '../../src/app/modules/storeNotification/storeNotification.model';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';
import { Payment } from '../../src/app/modules/payment/payment.model';
import { User } from '../../src/app/modules/user/user.model';
import { BILLING_JOBS } from '../../src/app/jobs';

const apple = appleClient as jest.Mocked<typeof appleClient>;
const google = googleClient as jest.Mocked<typeof googleClient>;

let accountToken: string;
let userId: string;

// What the mocked Apple side knows: signed transaction strings and the
// subscription's current status (as the App Store Server API reports it).
let signedTx: Map<string, AppleTransaction>;
let currentStatus: AppleSubscriptionStatus;

const sendApple = (type: string, tx: AppleTransaction, { uuid = `uuid-${type}-${tx.transactionId}`, subtype = null as string | null } = {}) => {
  const jws = `jws-${tx.transactionId}-${type}-${tx.revocationDate ? 'r' : ''}`;
  signedTx.set(jws, tx);
  apple.verifyNotification.mockResolvedValueOnce({
    notificationUUID: uuid,
    notificationType: type,
    subtype,
    signedDate: new Date(),
    environment: tx.environment,
    bundleId: 'app.romu.ios',
    signedTransactionInfo: jws,
    signedRenewalInfo: null,
  });
  return request(app).post('/api/v1/webhooks/apple').send({ signedPayload: 'signed.payload.value' });
};

const settle = () => storeNotificationService.idle();
const sub = () => Subscription.findOne({ originalTransactionId: '2000000000000001' }).lean();

// Google side
const pubsub = (rtdn: Record<string, unknown>, messageId = `msg-${Math.random().toString(36).slice(2)}`) =>
  request(app)
    .post('/api/v1/webhooks/google')
    .set('Authorization', 'Bearer google-signed-oidc-token')
    .send({
      message: { data: Buffer.from(JSON.stringify({ version: '1.0', packageName: 'app.romu.android', eventTimeMillis: String(Date.now()), ...rtdn })).toString('base64'), messageId },
      subscription: 'projects/romu/subscriptions/rtdn-push',
    });
const rtdn = (notificationType: number, purchaseToken = 'google-purchase-token-1') => ({
  subscriptionNotification: { version: '1.0', notificationType, purchaseToken, subscriptionId: 'romu_monthly' },
});

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
beforeEach(async () => {
  jest.clearAllMocks();
  signedTx = new Map();
  apple.verifyTransaction.mockImplementation(async (jws: string) => {
    const tx = signedTx.get(jws);
    if (!tx) throw new StoreVerificationError('unknown jws');
    return tx;
  });
  apple.getSubscriptionStatuses.mockImplementation(async () => [currentStatus]);

  await createVerifiedUser('natasha@example.com');
  const access = (await authServices.login({ email: 'natasha@example.com', password: PASSWORD })).accessToken;
  const cfg = await request(app).get('/api/v1/app/billing/config').set('Authorization', `Bearer ${access}`);
  accountToken = cfg.body.data.appAccountToken;
  userId = String((await User.findOne({ email: 'natasha@example.com' }))!._id);
});
afterEach(async () => {
  await settle();
  await clearTestDb();
});
afterAll(disconnectTestDb);

describe('POST /webhooks/apple', () => {
  it('links a purchase the app never verified, via appAccountToken; trial → paid → renewal', async () => {
    const trial = appleTx({ appAccountToken: accountToken });
    currentStatus = appleStatus(1, trial);
    await sendApple('SUBSCRIBED', trial, { subtype: 'INITIAL_BUY' }).expect(200);
    await settle();
    expect(await sub()).toMatchObject({ status: 'trial', autoRenew: true });
    expect(String((await sub())!.userId)).toBe(userId);
    expect(await Payment.countDocuments()).toBe(0);

    const m1 = applePaidMonth(1, { appAccountToken: accountToken });
    currentStatus = appleStatus(1, m1);
    await sendApple('DID_RENEW', m1).expect(200);
    const m2 = applePaidMonth(2, { appAccountToken: accountToken });
    currentStatus = appleStatus(1, m2);
    await sendApple('DID_RENEW', m2).expect(200);
    await settle();

    expect(await sub()).toMatchObject({ status: 'active', trialEndsAt: at(7) });
    expect((await Payment.find().sort({ occurredAt: 1 }).lean()).map((p) => [p.type, p.storeTransactionId, p.grossCents])).toEqual([
      ['new', m1.transactionId, 1199],
      ['renewal', m2.transactionId, 1199],
    ]);
    expect(await StoreNotification.countDocuments({ processedAt: { $ne: null }, error: null })).toBe(3);
  });

  it('cancel then expire; failed renewal with grace period; refund', async () => {
    const m1 = applePaidMonth(1, { appAccountToken: accountToken, expiresDate: new Date(Date.now() + 5 * DAY) });
    currentStatus = appleStatus(1, m1);
    await sendApple('SUBSCRIBED', m1, { subtype: 'RESUBSCRIBE' });

    currentStatus = appleStatus(1, m1, { autoRenew: false });
    await sendApple('DID_CHANGE_RENEWAL_STATUS', m1, { subtype: 'AUTO_RENEW_DISABLED' });
    await settle();
    expect(await sub()).toMatchObject({ status: 'cancelled', autoRenew: false });

    const ended = { ...m1, expiresDate: new Date(Date.now() - DAY) };
    currentStatus = appleStatus(2, ended, { autoRenew: false });
    await sendApple('EXPIRED', ended, { subtype: 'VOLUNTARY' });
    await settle();
    expect(await sub()).toMatchObject({ status: 'expired' });

    // Resubscribed, then a failed renewal inside the grace period.
    const graceEnd = new Date(Date.now() + 6 * DAY);
    currentStatus = appleStatus(4, ended, { gracePeriodExpiresDate: graceEnd, isInBillingRetryPeriod: true });
    await sendApple('DID_FAIL_TO_RENEW', ended, { subtype: 'GRACE_PERIOD' });
    await settle();
    expect(await sub()).toMatchObject({ status: 'grace_period', currentPeriodEnd: graceEnd });

    const refunded = { ...m1, revocationDate: new Date() };
    currentStatus = appleStatus(5, refunded);
    await sendApple('REFUND', refunded);
    await settle();
    expect(await sub()).toMatchObject({ status: 'refunded' });
    expect(await Payment.findOne({ type: 'refund' }).lean()).toMatchObject({ grossCents: -1199, netCents: -1019 });
  });

  it('duplicate notifications are stored and processed once', async () => {
    const m1 = applePaidMonth(1, { appAccountToken: accountToken });
    currentStatus = appleStatus(1, m1);
    await sendApple('DID_RENEW', m1, { uuid: 'same-uuid' }).expect(200);
    const dup = await sendApple('DID_RENEW', m1, { uuid: 'same-uuid' }).expect(200);
    expect(dup.body.message).toBe('Already received');
    await settle();

    expect(await StoreNotification.countDocuments()).toBe(1);
    expect(apple.getSubscriptionStatuses).toHaveBeenCalledTimes(1);
    expect(await Payment.countDocuments()).toBe(1);
  });

  it('out-of-order notifications end in the same state, with the right payment types', async () => {
    const m1 = applePaidMonth(1, { appAccountToken: accountToken });
    const m2 = applePaidMonth(2, { appAccountToken: accountToken });
    currentStatus = appleStatus(1, m2); // the store's current truth

    await sendApple('DID_RENEW', m2);
    await settle();
    await sendApple('DID_RENEW', m1); // delivered late
    await settle();

    expect(await sub()).toMatchObject({ status: 'active', currentPeriodEnd: m2.expiresDate });
    expect((await Payment.find().sort({ occurredAt: 1 }).lean()).map((p) => [p.storeTransactionId, p.type])).toEqual([
      [m1.transactionId, 'new'],
      [m2.transactionId, 'renewal'],
    ]);
  });

  it('rejects invalid signatures and other apps, storing nothing; TEST is accepted', async () => {
    apple.verifyNotification.mockRejectedValueOnce(new StoreVerificationError('Apple signature verification failed (VERIFICATION_FAILURE)'));
    await request(app).post('/api/v1/webhooks/apple').send({ signedPayload: 'forged' }).expect(400);
    await request(app).post('/api/v1/webhooks/apple').send({}).expect(400);

    apple.verifyNotification.mockResolvedValueOnce({
      notificationUUID: 'other-app', notificationType: 'DID_RENEW', subtype: null, signedDate: new Date(),
      environment: 'production', bundleId: 'com.someone.else', signedTransactionInfo: null, signedRenewalInfo: null,
    });
    await request(app).post('/api/v1/webhooks/apple').send({ signedPayload: 'x.y.z' }).expect(400);
    expect(await StoreNotification.countDocuments()).toBe(0);

    apple.verifyNotification.mockResolvedValueOnce({
      notificationUUID: 'test-1', notificationType: 'TEST', subtype: null, signedDate: new Date(),
      environment: 'sandbox', bundleId: 'app.romu.ios', signedTransactionInfo: null, signedRenewalInfo: null,
    });
    await request(app).post('/api/v1/webhooks/apple').send({ signedPayload: 'x.y.z' }).expect(200);
    await settle();
    expect(await StoreNotification.findOne().lean()).toMatchObject({ notificationType: 'TEST', processedAt: expect.any(Date) });
  });
});

describe('retry job', () => {
  it('retries notifications whose processing failed, until they succeed', async () => {
    const m1 = applePaidMonth(1, { appAccountToken: accountToken });
    currentStatus = appleStatus(1, m1);
    apple.getSubscriptionStatuses.mockRejectedValueOnce(new StoreApiError('App Store Server API: 503'));

    await sendApple('DID_RENEW', m1).expect(200); // still 200: stored first
    await settle();
    expect(await StoreNotification.findOne().lean()).toMatchObject({ processedAt: null, attempts: 1, error: expect.stringMatching(/503/) });
    expect(await Subscription.countDocuments()).toBe(0);

    // Not due yet (< 1 minute old)…
    expect(await storeNotificationService.retryUnprocessed()).toEqual({ due: 0, processed: 0 });
    // …a few minutes later it is.
    expect(await storeNotificationService.retryUnprocessed(new Date(Date.now() + 5 * 60 * 1000))).toEqual({ due: 1, processed: 1 });
    expect(await StoreNotification.findOne().lean()).toMatchObject({ processedAt: expect.any(Date), error: null, attempts: 2 });
    expect(await sub()).toMatchObject({ status: 'active' });
    expect(await Payment.countDocuments()).toBe(1);
  });

  it('does not retry permanent failures (bad inner signature, unknown product)', async () => {
    const odd = applePaidMonth(1, { appAccountToken: accountToken, productId: 'unknown.product' });
    currentStatus = appleStatus(1, odd);
    await sendApple('DID_RENEW', odd);
    await settle();
    expect(await StoreNotification.findOne().lean()).toMatchObject({ processedAt: null, attempts: 10 });
    expect(await storeNotificationService.retryUnprocessed(new Date(Date.now() + 60 * 60 * 1000))).toEqual({ due: 0, processed: 0 });
  });

  it('is scheduled every 10 minutes; voided purchases daily', () => {
    expect(BILLING_JOBS).toEqual({ retryStoreNotifications: '*/10 * * * *', googleVoidedPurchases: '30 3 * * *' });
  });
});

describe('POST /webhooks/google', () => {
  const owned = (p: GoogleSubscriptionPurchase) => ({ ...p, externalAccountIdentifiers: { obfuscatedExternalAccountId: accountToken } });
  const gsub = () => Subscription.findOne({ originalTransactionId: 'google-purchase-token-1' }).lean();

  it('checks the Pub/Sub OIDC token', async () => {
    google.verifyPushToken.mockRejectedValueOnce(new StoreVerificationError('Invalid Pub/Sub token'));
    await pubsub(rtdn(4)).expect(401);
    expect(await StoreNotification.countDocuments()).toBe(0);
  });

  it('re-fetches the subscription on every notification and acknowledges new purchases', async () => {
    google.getSubscription.mockResolvedValue(owned(googlePurchase({ acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' })));
    await pubsub(rtdn(4)).expect(200);
    await settle();
    expect(google.getSubscription).toHaveBeenCalledWith('google-purchase-token-1');
    expect(google.acknowledge).toHaveBeenCalledWith('romu_monthly', 'google-purchase-token-1');
    expect(await gsub()).toMatchObject({ status: 'trial', store: 'google' });
    expect(String((await gsub())!.userId)).toBe(userId);

    google.getSubscription.mockResolvedValue(owned(googlePaid(1)));
    await pubsub(rtdn(2)).expect(200);
    await settle();
    expect(await gsub()).toMatchObject({ status: 'active' });
    expect(await Payment.findOne().lean()).toMatchObject({ type: 'new', storeTransactionId: 'GPA.3300-0000-0000-00001..0' });

    // Cancelled (auto-renew off) during a paid period, then on hold.
    google.getSubscription.mockResolvedValue(owned(googlePaid(1, { subscriptionState: 'SUBSCRIPTION_STATE_CANCELED', line: { autoRenewingPlan: { autoRenewEnabled: false, recurringPrice: { currencyCode: 'EUR', units: '11', nanos: 990000000 } } } })));
    await pubsub(rtdn(3)).expect(200);
    await settle();
    expect(await gsub()).toMatchObject({ status: 'cancelled', autoRenew: false });

    google.getSubscription.mockResolvedValue(owned(googlePaid(1, { subscriptionState: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' })));
    await pubsub(rtdn(6)).expect(200);
    await settle();
    expect(await gsub()).toMatchObject({ status: 'grace_period' });
  });

  it('revocation + voided purchase: refunded with a negative payment, once', async () => {
    google.getSubscription.mockResolvedValue(owned(googlePaid(1)));
    await pubsub(rtdn(2)).expect(200);
    await settle();

    google.getSubscription.mockResolvedValue(owned(googlePaid(1, { subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' })));
    await pubsub(rtdn(12)).expect(200);
    await pubsub({ voidedPurchaseNotification: { purchaseToken: 'google-purchase-token-1', orderId: 'GPA.3300-0000-0000-00001..0', productType: 1, refundType: 1 } }).expect(200);
    await settle();

    expect(await gsub()).toMatchObject({ status: 'refunded', autoRenew: false });
    expect(await Payment.findOne({ type: 'refund' }).lean()).toMatchObject({ storeTransactionId: 'GPA.3300-0000-0000-00001..0:refund', grossCents: -1199 });

    // The daily Voided Purchases job finds the same order: nothing new.
    google.listVoidedPurchases.mockResolvedValueOnce([
      { orderId: 'GPA.3300-0000-0000-00001..0', purchaseToken: 'google-purchase-token-1', voidedTimeMillis: String(Date.now()) },
    ]);
    await storeNotificationService.syncGoogleVoidedPurchases();
    await storeNotificationService.syncGoogleVoidedPurchases();
    expect(await Payment.countDocuments({ type: 'refund' })).toBe(1);
    expect(await StoreNotification.countDocuments({ notificationId: /^voided:/ })).toBe(1);
  });

  it('the voided-purchases job catches refunds whose notification never came', async () => {
    google.getSubscription.mockResolvedValue(owned(googlePaid(1)));
    await pubsub(rtdn(2)).expect(200);
    await settle();

    google.getSubscription.mockResolvedValue(owned(googlePaid(1, { subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' })));
    google.listVoidedPurchases.mockResolvedValueOnce([
      { orderId: 'GPA.3300-0000-0000-00001..0', purchaseToken: 'google-purchase-token-1', voidedTimeMillis: String(Date.now()) },
    ]);
    expect(await storeNotificationService.syncGoogleVoidedPurchases()).toEqual({ voided: 1, added: 1 });
    expect(await gsub()).toMatchObject({ status: 'refunded' });
    expect(await Payment.countDocuments({ type: 'refund' })).toBe(1);
  });

  it('ignores other packages (200) and duplicate message ids', async () => {
    google.getSubscription.mockResolvedValue(owned(googlePurchase()));
    await request(app)
      .post('/api/v1/webhooks/google')
      .set('Authorization', 'Bearer t')
      .send({ message: { data: Buffer.from(JSON.stringify({ packageName: 'com.other', ...rtdn(4) })).toString('base64'), messageId: 'x1' } })
      .expect(200);
    expect(await StoreNotification.countDocuments()).toBe(0);

    await pubsub(rtdn(4), 'same-id').expect(200);
    await pubsub(rtdn(4), 'same-id').expect(200);
    await settle();
    expect(await StoreNotification.countDocuments()).toBe(1);
    expect(google.getSubscription).toHaveBeenCalledTimes(1);

    await request(app).post('/api/v1/webhooks/google').set('Authorization', 'Bearer t').send({}).expect(400);
  });
});
