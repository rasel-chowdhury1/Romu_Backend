// Shared by subscriptions, payments and store_notifications.
export const STORES = ['apple', 'google'] as const;
export const PLANS = ['monthly', 'yearly'] as const;

export const SUBSCRIPTION_STATUS = {
  TRIAL: 'trial',
  ACTIVE: 'active',
  CANCELLED: 'cancelled', // auto-renew off, still active until currentPeriodEnd
  GRACE_PERIOD: 'grace_period',
  EXPIRED: 'expired',
  REFUNDED: 'refunded',
} as const;

// Statuses that grant premium while currentPeriodEnd is in the future.
export const PREMIUM_STATUSES = [
  SUBSCRIPTION_STATUS.TRIAL,
  SUBSCRIPTION_STATUS.ACTIVE,
  SUBSCRIPTION_STATUS.CANCELLED,
  SUBSCRIPTION_STATUS.GRACE_PERIOD,
] as const;

export const STORE_ENVIRONMENTS = ['sandbox', 'production'] as const;

export type Store = (typeof STORES)[number];
export type Plan = (typeof PLANS)[number];
export type SubscriptionStatus =
  (typeof SUBSCRIPTION_STATUS)[keyof typeof SUBSCRIPTION_STATUS];
export type StoreEnvironment = (typeof STORE_ENVIRONMENTS)[number];

// Paywall plans (SPEC §8 "static plan config"), read-only in the Studio
// Settings page. Prices confirmed by the client (SPEC §10, 2026-12-08):
// €7.99 monthly, €39.99 yearly (€3.33/month, SAVE 58%). Changing a price here
// changes paywall text only: the real price lives in App Store Connect and
// Google Play Console.
//
// Store products must match docs/BILLING.md: in App Store Connect one
// subscription group with romu_monthly and romu_yearly; in Play Console two
// subscriptions romu_monthly and romu_yearly, each with one base plan
// (`monthly` / `yearly`) and a 7-day free-trial offer.
export const SUBSCRIPTION_PLAN_CONFIG = {
  currency: 'EUR',
  trialDays: 7, // applies to both plans
  plans: [
    {
      plan: 'monthly',
      productId: 'romu_monthly',
      price: 7.99,
      period: 'month',
      apple: { productId: 'romu_monthly' },
      google: { productId: 'romu_monthly', basePlanId: 'monthly', freeTrialOfferId: 'free-trial-7d' },
    },
    {
      plan: 'yearly',
      productId: 'romu_yearly',
      price: 39.99,
      period: 'year',
      apple: { productId: 'romu_yearly' },
      google: { productId: 'romu_yearly', basePlanId: 'yearly', freeTrialOfferId: 'free-trial-7d' },
    },
  ],
} as const satisfies {
  currency: string;
  trialDays: number;
  plans: readonly {
    plan: Plan;
    productId: string;
    price: number;
    period: 'month' | 'year';
    apple: { productId: string };
    google: { productId: string; basePlanId: string; freeTrialOfferId: string };
  }[];
};

// The plan a store product belongs to, or null for an unknown product.
export const planForProduct = (store: Store, productId?: string | null): Plan | null =>
  SUBSCRIPTION_PLAN_CONFIG.plans.find((p) => p[store].productId === productId)?.plan ?? null;

export const SUBSCRIPTION_PLAN_FOR = (plan: Plan) => SUBSCRIPTION_PLAN_CONFIG.plans.find((p) => p.plan === plan)!;
