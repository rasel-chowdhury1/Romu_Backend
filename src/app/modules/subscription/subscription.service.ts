import { Types } from 'mongoose';
import { Subscription } from './subscription.model';
import { PREMIUM_STATUSES, SUBSCRIPTION_PLAN_CONFIG } from './subscription.constants';

// SCHEMA.md: premium = a subscription in trial/active/cancelled/grace_period
// whose current period hasn't ended.
const isPremium = async (userId: Types.ObjectId | string) =>
  Boolean(
    await Subscription.exists({
      userId,
      status: { $in: PREMIUM_STATUSES },
      currentPeriodEnd: { $gt: new Date() },
    }),
  );

// Profile / Subscription screens. null until billing writes subscriptions.
const getActiveSummary = async (userId: Types.ObjectId | string) => {
  const sub = await Subscription.findOne({
    userId,
    status: { $in: PREMIUM_STATUSES },
    currentPeriodEnd: { $gt: new Date() },
  })
    .sort({ currentPeriodEnd: -1 })
    .lean();

  return sub
    ? {
        plan: sub.plan,
        store: sub.store,
        status: sub.status,
        autoRenew: sub.autoRenew,
        trialEndsAt: sub.trialEndsAt,
        currentPeriodEnd: sub.currentPeriodEnd,
        startedAt: sub.startedAt,
      }
    : null;
};

// Paywall / Settings plans with the per-store product ids. The yearly plan
// also gets its monthly equivalent and saving ("€5.00 / month", "SAVE 58%").
const planCatalog = () => {
  const { currency, trialDays, plans } = SUBSCRIPTION_PLAN_CONFIG;
  const monthly = plans.find((p) => p.plan === 'monthly')!.price;

  return {
    currency,
    trialDays,
    plans: plans.map((p) =>
      p.period === 'year'
        ? {
            ...p,
            pricePerMonth: Math.round((p.price / 12) * 100) / 100,
            savePercent: Math.round((1 - p.price / (monthly * 12)) * 100),
          }
        : p,
    ),
  };
};

export const subscriptionService = {
  planCatalog,
  isPremium,
  getActiveSummary,
};
