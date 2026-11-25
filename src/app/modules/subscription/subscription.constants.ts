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
