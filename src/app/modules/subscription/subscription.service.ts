import { Types } from 'mongoose';
import { Subscription } from './subscription.model';
import { PREMIUM_STATUSES } from './subscription.constants';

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

export const subscriptionService = {
  isPremium,
  getActiveSummary,
};
