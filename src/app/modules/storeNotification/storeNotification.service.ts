import httpStatus from 'http-status';
import { Types } from 'mongoose';
import AppError from '../../error/AppError';
import config from '../../config';
import { logger } from '../../utils/logger';
import { StoreNotification } from './storeNotification.model';
import {
  GOOGLE_RTDN_TYPES,
  GOOGLE_VOIDED_LOOKBACK_DAYS,
  GOOGLE_VOIDED_TYPE,
  STORE_NOTIFICATION_MAX_ATTEMPTS,
  STORE_NOTIFICATION_RETRY_AFTER_MS,
  STORE_NOTIFICATION_RETRY_BATCH,
  TEST_NOTIFICATION_TYPE,
} from './storeNotification.constants';
import { appleClient } from '../billing/apple.client';
import { googleClient } from '../billing/google.client';
import { mapAppleState, mapGoogleState } from '../billing/billing.mapping';
import { applyStoreState } from '../billing/billing.sync';
import { acknowledgeIfNeeded } from '../billing/billing.service';
import { StoreNotConfiguredError, StoreVerificationError } from '../billing/billing.errors';
import { SUBSCRIPTION_STATUS } from '../subscription/subscription.constants';

// Store server notifications: verify, store first (unique notificationId =
// idempotency), answer 200 at once, then process. Processing never trusts
// the payload alone: it re-reads the subscription from the store, so
// duplicates and out-of-order delivery converge on the store's current
// state. Failures keep `error` and are retried by a job.

const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

const store = async (doc: { store: 'apple' | 'google'; notificationId: string; notificationType: string; payload: Record<string, unknown> }) => {
  try {
    const created = await StoreNotification.create(doc);
    return { id: created._id, duplicate: false };
  } catch (err) {
    if (isDuplicateKey(err)) return { id: null, duplicate: true };
    throw err;
  }
};

// ---- receive ---------------------------------------------------------------

// POST /webhooks/apple: App Store Server Notifications V2 { signedPayload }.
const receiveApple = async (signedPayload: unknown) => {
  if (typeof signedPayload !== 'string' || !signedPayload) {
    throw new AppError(httpStatus.BAD_REQUEST, 'signedPayload is required');
  }
  let n;
  try {
    n = await appleClient.verifyNotification(signedPayload);
  } catch (err) {
    if (err instanceof StoreVerificationError) throw new AppError(httpStatus.BAD_REQUEST, err.message);
    throw err;
  }
  if (n.bundleId && n.bundleId !== config.billing.apple.bundleId) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Notification for another app');
  }

  return store({
    store: 'apple',
    notificationId: n.notificationUUID,
    notificationType: n.notificationType,
    payload: {
      subtype: n.subtype,
      signedDate: n.signedDate,
      environment: n.environment,
      signedTransactionInfo: n.signedTransactionInfo,
      signedRenewalInfo: n.signedRenewalInfo,
    },
  });
};

interface PubSubPush {
  message?: { data?: string; messageId?: string; message_id?: string; publishTime?: string };
  subscription?: string;
}

interface GoogleRtdn {
  packageName?: string;
  eventTimeMillis?: string;
  subscriptionNotification?: { notificationType?: number; purchaseToken?: string; subscriptionId?: string };
  voidedPurchaseNotification?: { purchaseToken?: string; orderId?: string; productType?: number; refundType?: number };
  testNotification?: Record<string, unknown>;
}

// POST /webhooks/google: Pub/Sub push of Real-time Developer Notifications.
const receiveGoogle = async (authorization: string | undefined, body: PubSubPush) => {
  try {
    await googleClient.verifyPushToken(authorization);
  } catch (err) {
    if (err instanceof StoreVerificationError) throw new AppError(httpStatus.UNAUTHORIZED, err.message);
    throw err;
  }

  const messageId = body.message?.messageId ?? body.message?.message_id;
  if (!messageId || !body.message?.data) throw new AppError(httpStatus.BAD_REQUEST, 'Not a Pub/Sub push message');

  let rtdn: GoogleRtdn;
  try {
    rtdn = JSON.parse(Buffer.from(body.message.data, 'base64').toString('utf8'));
  } catch {
    throw new AppError(httpStatus.BAD_REQUEST, 'Unreadable notification data');
  }
  // Another app's topic: acknowledge (200) so Pub/Sub stops, but ignore it.
  if (rtdn.packageName !== config.billing.google.packageName) {
    logger.warn(`Ignoring a Google notification for package ${rtdn.packageName}`);
    return { id: null, duplicate: false, ignored: true };
  }

  const type = rtdn.subscriptionNotification
    ? (GOOGLE_RTDN_TYPES[rtdn.subscriptionNotification.notificationType ?? -1] ?? `SUBSCRIPTION_${rtdn.subscriptionNotification.notificationType}`)
    : rtdn.voidedPurchaseNotification
      ? GOOGLE_VOIDED_TYPE
      : rtdn.testNotification
        ? TEST_NOTIFICATION_TYPE
        : 'OTHER';

  return store({ store: 'google', notificationId: messageId, notificationType: type, payload: rtdn as Record<string, unknown> });
};

// ---- process ---------------------------------------------------------------

const processApple = async (payload: Record<string, unknown>) => {
  const signed = payload.signedTransactionInfo as string | null;
  if (!signed) return; // e.g. TEST, or types without a transaction
  // The inner JWS is verified too (chain + bundle id), then the store is asked.
  const tx = await appleClient.verifyTransaction(signed);
  const statuses = await appleClient.getSubscriptionStatuses(tx.transactionId, tx.environment);
  const item = statuses.find((s) => s.transaction.originalTransactionId === tx.originalTransactionId);
  if (!item) throw new Error(`App Store has no status for ${tx.originalTransactionId}`);
  await applyStoreState(mapAppleState(item, [tx]), { kind: 'store' });
};

// Refund / chargeback of a Google order. If the store also took access away
// (subscription no longer live) the subscription becomes `refunded`.
const processGoogleVoided = async (purchaseToken: string, orderId: string, voidedAt: Date) => {
  const purchase = await googleClient.getSubscription(purchaseToken);
  const state = mapGoogleState(purchaseToken, purchase);
  if (!state) return;
  if (state.status === SUBSCRIPTION_STATUS.EXPIRED) {
    state.status = SUBSCRIPTION_STATUS.REFUNDED;
    state.autoRenew = false;
  }
  state.refunds = [{ storeTransactionId: orderId, occurredAt: voidedAt }];
  await applyStoreState(state, { kind: 'store' });
};

const processGoogle = async (type: string, payload: GoogleRtdn) => {
  const eventAt = payload.eventTimeMillis ? new Date(Number(payload.eventTimeMillis)) : new Date();

  if (payload.voidedPurchaseNotification) {
    const { purchaseToken, orderId, productType } = payload.voidedPurchaseNotification;
    if (productType !== 1 || !purchaseToken || !orderId) return; // 1 = subscription
    await processGoogleVoided(purchaseToken, orderId, eventAt);
    return;
  }

  const token = payload.subscriptionNotification?.purchaseToken;
  if (!token) return; // test notification
  const purchase = await googleClient.getSubscription(token);
  const state = mapGoogleState(token, purchase, { revoked: type === 'SUBSCRIPTION_REVOKED' });
  if (!state) return; // still pending
  await applyStoreState(state, { kind: 'store' });
  await acknowledgeIfNeeded(state);
};

// Process one stored notification. Safe to call again: a processed one is
// skipped, and every step is idempotent.
const processNotification = async (id: Types.ObjectId | string) => {
  const n = await StoreNotification.findOneAndUpdate(
    { _id: id, processedAt: null },
    { $inc: { attempts: 1 }, $set: { lastAttemptAt: new Date() } },
    { new: true },
  ).lean();
  if (!n) return false;

  try {
    if (n.notificationType !== TEST_NOTIFICATION_TYPE) {
      if (n.store === 'apple') await processApple(n.payload);
      else await processGoogle(n.notificationType, n.payload as GoogleRtdn);
    }
    await StoreNotification.updateOne({ _id: n._id }, { $set: { processedAt: new Date(), error: null } });
    return true;
  } catch (err) {
    const message = (err as Error).message || String(err);
    // A bad signature or an unknown product won't fix itself: stop retrying.
    const permanent = err instanceof StoreVerificationError;
    await StoreNotification.updateOne(
      { _id: n._id },
      { $set: { error: message, ...(permanent && { attempts: STORE_NOTIFICATION_MAX_ATTEMPTS }) } },
    );
    const level = err instanceof StoreNotConfiguredError ? 'warn' : 'error';
    logger[level](`Store notification ${n.store}/${n.notificationType} ${n.notificationId} failed: ${message}`);
    return false;
  }
};

// Right after the 200: processing must not hold up the store's request.
const pending = new Set<Promise<unknown>>();
const processInBackground = (id: Types.ObjectId) => {
  const p = processNotification(id)
    .catch((err) => logger.error(`Store notification processing crashed: ${(err as Error).message}`))
    .finally(() => pending.delete(p));
  pending.add(p);
};
// Tests (and shutdown) can wait for background processing to finish.
const idle = async () => {
  while (pending.size) await Promise.all([...pending]);
};

// Job: unprocessed notifications older than a minute, oldest first.
const retryUnprocessed = async (now = new Date()) => {
  const due = await StoreNotification.find({
    processedAt: null,
    attempts: { $lt: STORE_NOTIFICATION_MAX_ATTEMPTS },
    createdAt: { $lte: new Date(now.getTime() - STORE_NOTIFICATION_RETRY_AFTER_MS) },
  })
    .sort({ createdAt: 1 })
    .limit(STORE_NOTIFICATION_RETRY_BATCH)
    .select('_id')
    .lean();

  let processed = 0;
  for (const { _id } of due) if (await processNotification(_id)) processed++;
  return { due: due.length, processed };
};

// Daily job: the Voided Purchases API catches refunds whose notification
// was missed. Each voided order becomes a notification (`voided:<orderId>`,
// deduplicated), processed like the others.
const syncGoogleVoidedPurchases = async (now = new Date()) => {
  const since = new Date(now.getTime() - GOOGLE_VOIDED_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const voided = await googleClient.listVoidedPurchases(since);

  let added = 0;
  for (const v of voided) {
    if (!v.orderId || !v.purchaseToken) continue;
    const { id, duplicate } = await store({
      store: 'google',
      notificationId: `voided:${v.orderId}`,
      notificationType: GOOGLE_VOIDED_TYPE,
      payload: {
        packageName: config.billing.google.packageName,
        eventTimeMillis: v.voidedTimeMillis,
        voidedPurchaseNotification: { purchaseToken: v.purchaseToken, orderId: v.orderId, productType: 1 },
        source: 'voided_purchases_api',
      },
    });
    if (!duplicate && id) {
      added++;
      await processNotification(id);
    }
  }
  return { voided: voided.length, added };
};

export const storeNotificationService = {
  receiveApple,
  receiveGoogle,
  processNotification,
  processInBackground,
  idle,
  retryUnprocessed,
  syncGoogleVoidedPurchases,
};
