import { randomUUID } from 'crypto';
import httpStatus from 'http-status';
import { Types } from 'mongoose';
import AppError from '../../error/AppError';
import { logger } from '../../utils/logger';
import { User } from '../user/user.model';
import { Subscription } from '../subscription/subscription.model';
import { StoreEnvironment } from '../subscription/subscription.constants';
import { subscriptionService } from '../subscription/subscription.service';
import { appleClient, AppleTransaction } from './apple.client';
import { googleClient } from './google.client';
import { mapAppleState, mapGoogleState, StoreState } from './billing.mapping';
import { applyStoreState, PurchaseOwnershipError, SyncMode } from './billing.sync';
import { StoreApiError, StoreNotConfiguredError, StoreVerificationError } from './billing.errors';

type Id = Types.ObjectId | string;

// The UUID the app passes to the store with every purchase (Apple
// appAccountToken / Google obfuscatedExternalAccountId). Created once, on
// first use, and never changed: it is how store events find the user.
const ensureAppAccountToken = async (userId: Id): Promise<string> => {
  const user = await User.findById(userId).select('appAccountToken').lean();
  if (!user) throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  if (user.appAccountToken) return user.appAccountToken;

  // Atomic: two parallel first requests end up with the same token.
  const updated = await User.findOneAndUpdate(
    { _id: userId, $or: [{ appAccountToken: { $exists: false } }, { appAccountToken: null }] },
    { $set: { appAccountToken: randomUUID() } },
    { new: true },
  )
    .select('appAccountToken')
    .lean();
  if (updated?.appAccountToken) return updated.appAccountToken;

  const again = await User.findById(userId).select('appAccountToken').lean();
  return again!.appAccountToken!;
};

// GET /app/billing/config: everything the paywall needs to start a purchase.
const getConfig = async (userId: Id) => ({
  ...subscriptionService.planCatalog(),
  appAccountToken: await ensureAppAccountToken(userId),
});

// Store problems → HTTP errors the app can act on.
const asHttpError = (err: unknown): unknown => {
  if (err instanceof PurchaseOwnershipError) return new AppError(httpStatus.CONFLICT, err.message);
  if (err instanceof StoreVerificationError) {
    return new AppError(httpStatus.BAD_REQUEST, `We couldn't verify this purchase: ${err.message}`);
  }
  if (err instanceof StoreNotConfiguredError) {
    logger.error(`Billing not configured: ${err.message}`);
    return new AppError(httpStatus.SERVICE_UNAVAILABLE, 'Purchases are not available right now');
  }
  if (err instanceof StoreApiError) {
    logger.error(err.message);
    return new AppError(httpStatus.BAD_GATEWAY, 'The store could not be reached. Please try again.');
  }
  return err;
};

const withStoreErrors = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    throw asHttpError(err);
  }
};

// ---- Apple ---------------------------------------------------------------

// The authoritative state of the subscription `tx` belongs to, plus every
// other subscription of that customer (restore).
const appleStates = async (tx: AppleTransaction, extra: AppleTransaction[] = []) => {
  const statuses = await appleClient.getSubscriptionStatuses(tx.transactionId, tx.environment);
  return statuses.map((item) => mapAppleState(item, [tx, ...extra]));
};

const appleStateFor = async (tx: AppleTransaction) => {
  const state = (await appleStates(tx)).find((s) => s.originalTransactionId === tx.originalTransactionId);
  if (!state) throw new StoreApiError(`App Store has no status for ${tx.originalTransactionId}`);
  return state;
};

// ---- Google --------------------------------------------------------------

const googleStateFor = async (purchaseToken: string) => {
  const purchase = await googleClient.getSubscription(purchaseToken);
  return { purchase, state: mapGoogleState(purchaseToken, purchase) };
};

// Google refunds unacknowledged purchases after 3 days. Never fails the
// caller: the next notification for this purchase acknowledges again.
export const acknowledgeIfNeeded = async (state: StoreState) => {
  if (state.store !== 'google' || !state.needsAcknowledge) return;
  try {
    await googleClient.acknowledge(state.productId, state.originalTransactionId);
  } catch (err) {
    logger.error(`Acknowledge failed for a Google purchase (${state.productId}): ${(err as Error).message}`);
  }
};

// ---- verify / restore ------------------------------------------------------

type VerifyInput =
  | { store: 'apple'; signedTransaction: string }
  | { store: 'google'; purchaseToken: string; productId?: string };

const claim = (userId: Id): SyncMode => ({ kind: 'claim', userId });

// POST /app/billing/verify: right after a purchase. The client's copy is
// only used to find the purchase; the state comes from the store itself.
const verifyPurchase = (userId: Id, input: VerifyInput) =>
  withStoreErrors(async () => {
    let state: StoreState;
    if (input.store === 'apple') {
      const tx = await appleClient.verifyTransaction(input.signedTransaction);
      state = await appleStateFor(tx);
    } else {
      const { state: googleState } = await googleStateFor(input.purchaseToken);
      if (!googleState) {
        // Pending (e.g. cash payment not completed): nothing to store yet.
        return { pending: true, subscription: await subscriptionService.getLatestSummary(userId) };
      }
      if (input.productId && input.productId !== googleState.productId) {
        throw new StoreVerificationError('The purchase is for a different product');
      }
      state = googleState;
    }

    await applyStoreState(state, claim(userId));
    await acknowledgeIfNeeded(state);
    return { pending: false, subscription: await subscriptionService.getLatestSummary(userId) };
  });

type RestoreInput =
  | { store: 'apple'; signedTransactions?: string[] }
  | { store: 'google'; purchaseTokens?: string[] };

// POST /app/billing/restore ("Restore purchases"): re-reads every purchase
// we know for this user plus the ones the device sends, and links the ones
// that are theirs. Purchases of another live account are reported, not
// linked.
const restore = (userId: Id, input: RestoreInput) =>
  withStoreErrors(async () => {
    const restored: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    const known = await Subscription.find({ userId, store: input.store }).select('originalTransactionId environment').lean();

    const apply = async (state: StoreState) => {
      try {
        await applyStoreState(state, claim(userId));
        await acknowledgeIfNeeded(state);
        restored.push(state.originalTransactionId);
      } catch (err) {
        if (err instanceof PurchaseOwnershipError) skipped.push({ id: state.originalTransactionId, reason: err.reason });
        else throw err;
      }
    };

    if (input.store === 'apple') {
      // One verified transaction per environment is enough: statuses and
      // history cover the whole customer.
      const anchors = new Map<StoreEnvironment, AppleTransaction | string>();
      for (const jws of input.signedTransactions ?? []) {
        const tx = await appleClient.verifyTransaction(jws);
        if (!anchors.has(tx.environment)) anchors.set(tx.environment, tx);
      }
      for (const k of known) if (!anchors.has(k.environment)) anchors.set(k.environment, k.originalTransactionId);

      for (const [env, anchor] of anchors) {
        const anchorId = typeof anchor === 'string' ? anchor : anchor.transactionId;
        const history = await appleClient.getTransactionHistory(anchorId, env);
        const statuses = await appleClient.getSubscriptionStatuses(anchorId, env);
        for (const item of statuses) await apply(mapAppleState(item, history));
      }
    } else {
      const tokens = new Set([...(input.purchaseTokens ?? []), ...known.map((k) => k.originalTransactionId)]);
      for (const token of tokens) {
        try {
          const { state } = await googleStateFor(token);
          if (state) await apply(state);
        } catch (err) {
          // A token Google no longer knows (or never did) shouldn't stop the rest.
          if (err instanceof StoreVerificationError) skipped.push({ id: token, reason: 'not_found' });
          else throw err;
        }
      }
    }

    return { restored: restored.length, skipped, subscription: await subscriptionService.getLatestSummary(userId) };
  });

// GET /app/billing/subscription (Subscription screen).
const getSubscription = async (userId: Id) => ({
  subscription: await subscriptionService.getLatestSummary(userId),
});

export const billingService = {
  ensureAppAccountToken,
  getConfig,
  verifyPurchase,
  restore,
  getSubscription,
};
