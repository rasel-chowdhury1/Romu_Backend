import { PipelineStage } from 'mongoose';
import { Subscription } from '../subscription/subscription.model';
import { PREMIUM_STATUSES, SUBSCRIPTION_STATUS } from '../subscription/subscription.constants';
import { USER_STATUS } from '../user/user.constants';
import { User } from '../user/user.model';
import { TSubscription } from '../subscription/subscription.interface';
import {
  ADMIN_USER_SUBSCRIPTION_STATUSES,
  AdminUserPlanFilter,
  AdminUserSubscriptionStatus,
} from './adminUsers.constants';

// M3: the one place that decides a user's "current subscription" and Studio
// status. The list, the counts, the user detail and the Overview all use
// these stages, so the rule has no second (JS) copy.
//
// Current subscription (production only, D2):
//   1. the live one that ends last (live = trial/active/cancelled/grace_period
//      with currentPeriodEnd > now; same as subscriptionService.getLiveProduction),
//   2. else the one with the latest currentPeriodEnd (then startedAt, _id),
//   3. else none.
//
// subscriptionStatus, first match wins:
//   blocked    ← User.status blocked (the row still shows the subscription)
//   on_trial   ← live trial
//   subscribed ← live active / grace_period
//   cancels    ← live cancelled (auto-renew off, still premium until it ends)
//   expired    ← everything else: none, sandbox only, expired, refunded, or a
//                premium status whose period already ended (a missed update)
//
// plan: `trial` for a live trial, else the subscription's plan (ended ones
// too), else null. The plan filter uses the same value.

// Fields the lookup keeps; never originalTransactionId, appAccountToken or environment.
export type CurrentSubscriptionDoc = Pick<
  TSubscription,
  'plan' | 'store' | 'status' | 'autoRenew' | 'currentPeriodEnd' | 'trialEndsAt' | 'startedAt' | 'cancelledAt' | 'productId'
> & { isLive: boolean };

export type SubscriptionFields = {
  currentSubscription?: CurrentSubscriptionDoc | null;
  subscriptionStatus: AdminUserSubscriptionStatus;
  plan: AdminUserPlanFilter | null;
};

const SUB = '$currentSubscription';
const isLive = { $eq: [`${SUB}.isLive`, true] };

// Expects user documents with `_id` and `status`. Served by the
// subscriptions { userId: 1, status: 1 } index (userId prefix).
export const currentSubscriptionStages = (now: Date): PipelineStage[] => [
  {
    $lookup: {
      from: Subscription.collection.collectionName,
      localField: '_id',
      foreignField: 'userId',
      pipeline: [
        { $match: { environment: 'production' } },
        {
          $addFields: {
            isLive: { $and: [{ $in: ['$status', [...PREMIUM_STATUSES]] }, { $gt: ['$currentPeriodEnd', now] }] },
          },
        },
        { $sort: { isLive: -1, currentPeriodEnd: -1, startedAt: -1, _id: -1 } },
        { $limit: 1 },
        {
          $project: {
            _id: 0,
            plan: 1,
            store: 1,
            status: 1,
            autoRenew: 1,
            currentPeriodEnd: 1,
            trialEndsAt: 1,
            startedAt: 1,
            cancelledAt: 1,
            productId: 1,
            isLive: 1,
          },
        },
      ],
      as: 'currentSubscription',
    },
  },
  { $set: { currentSubscription: { $ifNull: [{ $first: `${SUB}` }, null] } } },
  {
    $set: {
      subscriptionStatus: {
        $switch: {
          branches: [
            { case: { $eq: ['$status', USER_STATUS.BLOCKED] }, then: 'blocked' },
            { case: { $not: [isLive] }, then: 'expired' },
            { case: { $eq: [`${SUB}.status`, SUBSCRIPTION_STATUS.TRIAL] }, then: 'on_trial' },
            {
              case: { $in: [`${SUB}.status`, [SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.GRACE_PERIOD]] },
              then: 'subscribed',
            },
            { case: { $eq: [`${SUB}.status`, SUBSCRIPTION_STATUS.CANCELLED] }, then: 'cancels' },
          ],
          default: 'expired',
        },
      },
      plan: {
        $switch: {
          branches: [
            { case: { $eq: [SUB, null] }, then: null },
            { case: { $and: [isLive, { $eq: [`${SUB}.status`, SUBSCRIPTION_STATUS.TRIAL] }] }, then: 'trial' },
          ],
          default: `${SUB}.plan`,
        },
      },
    },
  },
];

export type AdminUserCounts = { total: number } & Record<AdminUserSubscriptionStatus, number>;

// Users per subscriptionStatus among `match` (all users by default), every
// key present. O(matched users): one indexed lookup each.
export const countUsersByStatus = async (match: Record<string, unknown> = {}, now = new Date()) => {
  const groups = await User.aggregate<{ _id: AdminUserSubscriptionStatus; n: number }>([
    { $match: match },
    { $project: { status: 1 } },
    ...currentSubscriptionStages(now),
    { $group: { _id: '$subscriptionStatus', n: { $sum: 1 } } },
  ]);
  const counts = Object.fromEntries(ADMIN_USER_SUBSCRIPTION_STATUSES.map((s) => [s, 0])) as Record<
    AdminUserSubscriptionStatus,
    number
  >;
  for (const g of groups) counts[g._id] = g.n;
  const total = ADMIN_USER_SUBSCRIPTION_STATUSES.reduce((sum, s) => sum + counts[s], 0);
  return { total, ...counts } as AdminUserCounts;
};
