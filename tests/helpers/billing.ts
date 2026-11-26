import { AppleRenewal, AppleSubscriptionStatus, AppleTransaction } from '../../src/app/modules/billing/apple.client';
import { GoogleSubscriptionPurchase } from '../../src/app/modules/billing/google.client';

// Builders for what the (mocked) store clients return.

export const DAY = 24 * 60 * 60 * 1000;
// Purchases start yesterday at 08:00 UTC, so trials and periods are live now.
export const T0 = new Date(Math.floor(Date.now() / DAY) * DAY - DAY + 8 * 60 * 60 * 1000);
export const at = (days: number) => new Date(T0.getTime() + days * DAY);

export const appleTx = (overrides: Partial<AppleTransaction> = {}): AppleTransaction => ({
  transactionId: '2000000000000001',
  originalTransactionId: '2000000000000001',
  productId: 'romu_monthly',
  bundleId: 'app.romu.ios',
  purchaseDate: T0,
  originalPurchaseDate: T0,
  expiresDate: at(7),
  appAccountToken: null,
  environment: 'production',
  price: 0,
  currency: 'EUR',
  storefront: 'LTU',
  isFreeTrial: true,
  revocationDate: null,
  ...overrides,
});

// Paid month n (1 = first paid month after the 7-day trial).
export const applePaidMonth = (n: number, overrides: Partial<AppleTransaction> = {}) =>
  appleTx({
    transactionId: `200000000000000${1 + n}`,
    purchaseDate: at(7 + (n - 1) * 30),
    expiresDate: at(7 + n * 30),
    isFreeTrial: false,
    price: 11990,
    ...overrides,
  });

export const appleRenewal = (overrides: Partial<AppleRenewal> = {}): AppleRenewal => ({
  autoRenew: true,
  gracePeriodExpiresDate: null,
  isInBillingRetryPeriod: false,
  ...overrides,
});

export const appleStatus = (
  status: number,
  transaction: AppleTransaction,
  renewal: Partial<AppleRenewal> = {},
): AppleSubscriptionStatus => ({ status, transaction, renewal: appleRenewal(renewal) });

export const googlePurchase = (overrides: Partial<GoogleSubscriptionPurchase> & {
  line?: Record<string, unknown>;
} = {}): GoogleSubscriptionPurchase => {
  const { line, ...rest } = overrides;
  return {
    kind: 'androidpublisher#subscriptionPurchaseV2',
    regionCode: 'LT',
    startTime: T0.toISOString(),
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    externalAccountIdentifiers: {},
    lineItems: [
      {
        productId: 'romu_monthly',
        expiryTime: at(7).toISOString(),
        autoRenewingPlan: { autoRenewEnabled: true, recurringPrice: { currencyCode: 'EUR', units: '11', nanos: 990000000 } },
        offerDetails: { basePlanId: 'monthly', offerId: 'free-trial-7d' },
        offerPhase: { freeTrial: {} },
        latestSuccessfulOrderId: 'GPA.3300-0000-0000-00001',
        ...line,
      },
    ],
    ...rest,
  };
};

// The same Google purchase after the trial converted (paid month n).
export const googlePaid = (n: number, overrides: Partial<GoogleSubscriptionPurchase> & { line?: Record<string, unknown> } = {}) =>
  googlePurchase({
    ...overrides,
    line: {
      expiryTime: at(7 + n * 30).toISOString(),
      offerPhase: { basePrice: {} },
      latestSuccessfulOrderId: `GPA.3300-0000-0000-00001..${n - 1}`,
      ...overrides.line,
    },
  });
