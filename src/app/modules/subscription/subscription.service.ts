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

export const subscriptionService = {
  isPremium,
};
