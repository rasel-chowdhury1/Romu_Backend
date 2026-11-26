import {
  Plan,
  planForProduct,
  Store,
  StoreEnvironment,
  SUBSCRIPTION_PLAN_FOR,
  SUBSCRIPTION_STATUS,
  SubscriptionStatus,
} from '../subscription/subscription.constants';
import { AppleSubscriptionStatus, AppleTransaction } from './apple.client';
import { GoogleSubscriptionPurchase } from './google.client';
import { StoreVerificationError } from './billing.errors';
import { appleMilliunitsToMinor, googleMoneyToMinor, toCountryCode } from './money';

// Pure: turns what a store reports into the state we store (SCHEMA.md
// subscriptions) plus the charges and refunds it implies. No I/O.

export interface StoreCharge {
  storeTransactionId: string; // Apple transactionId / Google orderId
  grossCents: number;
  currency: string;
  country?: string;
  occurredAt: Date;
}

export interface StoreRefund {
  storeTransactionId: string; // the refunded charge
  occurredAt: Date;
}

export interface StoreState {
  store: Store;
  originalTransactionId: string; // Apple original txn id / Google purchase token
  productId: string;
  plan: Plan;
  status: SubscriptionStatus;
  autoRenew: boolean;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  startedAt: Date;
  environment: StoreEnvironment;
  appAccountToken: string | null;
  charges: StoreCharge[];
  refunds: StoreRefund[];
  // Google: the earlier purchase token this one replaces (resubscribe, plan change)
  supersedes: string | null;
  // Google: still needs purchases.subscriptions.acknowledge
  needsAcknowledge: boolean;
}

const planOf = (store: Store, productId?: string | null): Plan => {
  const plan = planForProduct(store, productId);
  if (!plan) throw new StoreVerificationError(`Unknown ${store} product: ${productId ?? '(none)'}`);
  return plan;
};

// ---- Apple ------------------------------------------------------------------

const APPLE_STATUS = { ACTIVE: 1, EXPIRED: 2, BILLING_RETRY: 3, GRACE_PERIOD: 4, REVOKED: 5 } as const;

// `item` is the authoritative state from the App Store Server API; `seen`
// are other verified transactions of this subscription (the notification's,
// the app's, history), used for charges and refunds.
export const mapAppleState = (item: AppleSubscriptionStatus, seen: AppleTransaction[] = []): StoreState => {
  const tx = item.transaction;
  const renewal = item.renewal;
  const all = [tx, ...seen].filter((t) => t.originalTransactionId === tx.originalTransactionId);
  const unique = [...new Map(all.map((t) => [t.transactionId, t])).values()];

  let status: SubscriptionStatus;
  let currentPeriodEnd = tx.expiresDate ?? new Date(0);
  if (item.status === APPLE_STATUS.REVOKED || tx.revocationDate) {
    status = SUBSCRIPTION_STATUS.REFUNDED;
  } else if (item.status === APPLE_STATUS.GRACE_PERIOD) {
    status = SUBSCRIPTION_STATUS.GRACE_PERIOD;
    // Access continues until the grace period ends.
    currentPeriodEnd = renewal?.gracePeriodExpiresDate ?? currentPeriodEnd;
  } else if (item.status === APPLE_STATUS.ACTIVE) {
    // A trial keeps `trial` even with auto-renew off ("Day N of 7").
    status = tx.isFreeTrial
      ? SUBSCRIPTION_STATUS.TRIAL
      : renewal && !renewal.autoRenew
        ? SUBSCRIPTION_STATUS.CANCELLED
        : SUBSCRIPTION_STATUS.ACTIVE;
  } else {
    // 2 expired, 3 billing retry without grace: no access.
    status = SUBSCRIPTION_STATUS.EXPIRED;
  }

  const trial = unique.find((t) => t.isFreeTrial);

  return {
    store: 'apple',
    originalTransactionId: tx.originalTransactionId,
    productId: tx.productId ?? '',
    plan: planOf('apple', tx.productId),
    status,
    autoRenew: renewal?.autoRenew ?? false,
    trialEndsAt: trial?.expiresDate ?? null,
    currentPeriodEnd,
    startedAt: tx.originalPurchaseDate ?? tx.purchaseDate ?? new Date(),
    environment: tx.environment,
    appAccountToken: tx.appAccountToken,
    charges: unique
      .filter((t) => !t.isFreeTrial && t.price && t.price > 0 && t.currency)
      .map((t) => ({
        storeTransactionId: t.transactionId,
        grossCents: appleMilliunitsToMinor(t.price!, t.currency!),
        currency: t.currency!,
        country: toCountryCode(t.storefront),
        occurredAt: t.purchaseDate ?? new Date(),
      })),
    refunds: unique
      .filter((t) => t.revocationDate)
      .map((t) => ({ storeTransactionId: t.transactionId, occurredAt: t.revocationDate! })),
    supersedes: null,
    needsAcknowledge: false,
  };
};

// ---- Google -----------------------------------------------------------------

const GOOGLE_STATE = {
  ACTIVE: 'SUBSCRIPTION_STATE_ACTIVE',
  CANCELED: 'SUBSCRIPTION_STATE_CANCELED',
  IN_GRACE_PERIOD: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
  ON_HOLD: 'SUBSCRIPTION_STATE_ON_HOLD',
  PAUSED: 'SUBSCRIPTION_STATE_PAUSED',
  EXPIRED: 'SUBSCRIPTION_STATE_EXPIRED',
  PENDING: 'SUBSCRIPTION_STATE_PENDING',
  PENDING_PURCHASE_CANCELED: 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED',
} as const;

// Start of the period that ends at `end` (the charge for it).
const periodStart = (end: Date, plan: Plan) => {
  const d = new Date(end);
  if (SUBSCRIPTION_PLAN_FOR(plan).period === 'year') d.setUTCFullYear(d.getUTCFullYear() - 1);
  else d.setUTCMonth(d.getUTCMonth() - 1);
  return d;
};

// `revoked`: the purchase was refunded and access removed (RTDN
// SUBSCRIPTION_REVOKED or a voided purchase). Returns null for a pending
// purchase (not paid yet: store nothing).
export const mapGoogleState = (
  purchaseToken: string,
  p: GoogleSubscriptionPurchase,
  { revoked = false, now = new Date() }: { revoked?: boolean; now?: Date } = {},
): StoreState | null => {
  if (p.subscriptionState === GOOGLE_STATE.PENDING) return null;

  const line = p.lineItems?.[0];
  if (!line) throw new StoreVerificationError('Google purchase has no line items');
  const plan = planOf('google', line.productId);
  const expiry = line.expiryTime ? new Date(line.expiryTime) : now;
  const inTrial = Boolean(line.offerPhase?.freeTrial);
  const autoRenew = Boolean(line.autoRenewingPlan?.autoRenewEnabled);

  let status: SubscriptionStatus;
  switch (p.subscriptionState) {
    case GOOGLE_STATE.ACTIVE:
      status = inTrial ? SUBSCRIPTION_STATUS.TRIAL : SUBSCRIPTION_STATUS.ACTIVE;
      break;
    case GOOGLE_STATE.CANCELED:
      // Auto-renew off, entitled until expiry; a trial stays `trial`.
      status =
        expiry > now ? (inTrial ? SUBSCRIPTION_STATUS.TRIAL : SUBSCRIPTION_STATUS.CANCELLED) : SUBSCRIPTION_STATUS.EXPIRED;
      break;
    case GOOGLE_STATE.IN_GRACE_PERIOD:
      status = SUBSCRIPTION_STATUS.GRACE_PERIOD;
      break;
    default:
      // ON_HOLD, PAUSED, EXPIRED, PENDING_PURCHASE_CANCELED: no access.
      status = SUBSCRIPTION_STATUS.EXPIRED;
  }
  if (revoked) status = SUBSCRIPTION_STATUS.REFUNDED;

  const price = line.autoRenewingPlan?.recurringPrice;
  const orderId = line.latestSuccessfulOrderId;
  const charges: StoreCharge[] =
    !inTrial && orderId && price?.currencyCode && p.subscriptionState !== GOOGLE_STATE.PENDING_PURCHASE_CANCELED
      ? [
          {
            storeTransactionId: orderId,
            grossCents: googleMoneyToMinor(price, price.currencyCode),
            currency: price.currencyCode,
            country: toCountryCode(p.regionCode),
            occurredAt: periodStart(expiry, plan),
          },
        ]
      : [];

  return {
    store: 'google',
    originalTransactionId: purchaseToken,
    productId: line.productId ?? '',
    plan,
    status,
    autoRenew: status === SUBSCRIPTION_STATUS.REFUNDED ? false : autoRenew,
    trialEndsAt: inTrial ? expiry : null,
    currentPeriodEnd: expiry,
    startedAt: p.startTime ? new Date(p.startTime) : now,
    environment: p.testPurchase ? 'sandbox' : 'production',
    appAccountToken: p.externalAccountIdentifiers?.obfuscatedExternalAccountId?.toLowerCase() ?? null,
    charges,
    refunds: [],
    supersedes: p.linkedPurchaseToken ?? null,
    needsAcknowledge: p.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING',
  };
};
