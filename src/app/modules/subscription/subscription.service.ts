import { Types } from 'mongoose';
import config from '../../config';
import { Subscription } from './subscription.model';
import { TSubscription } from './subscription.interface';
import {
  PREMIUM_STATUSES,
  SUBSCRIPTION_PLAN_CONFIG,
  SUBSCRIPTION_PLAN_FOR,
  SUBSCRIPTION_STATUS,
} from './subscription.constants';
import { Payment } from '../payment/payment.model';
import { User } from '../user/user.model';
import { toLocalDate } from '../practiceSession/streak';

type Id = Types.ObjectId | string;
const DAY_MS = 24 * 60 * 60 * 1000;

// SCHEMA.md: premium = a subscription in trial/active/cancelled/grace_period
// whose current period hasn't ended. Sandbox purchases count too (App
// Review tests with them); they're only kept out of earnings.
const liveFilter = (userId: Id, now = new Date()) => ({
  userId,
  status: { $in: PREMIUM_STATUSES },
  currentPeriodEnd: { $gt: now },
});

const isPremium = async (userId: Id, now = new Date()) => Boolean(await Subscription.exists(liveFilter(userId, now)));

// Studio (decision D2): admin views ignore sandbox purchases. The live
// production subscription that ends last, or null.
const getLiveProduction = (userId: Id, now = new Date()) =>
  Subscription.findOne({ ...liveFilter(userId, now), environment: 'production' })
    .sort({ currentPeriodEnd: -1 })
    .lean();

// Where the user changes or cancels (we can't do it in-app).
const manageUrl = (sub: Pick<TSubscription, 'store' | 'productId'>) =>
  sub.store === 'apple'
    ? 'https://apps.apple.com/account/subscriptions'
    : `https://play.google.com/store/account/subscriptions?package=${encodeURIComponent(
        config.billing.google.packageName ?? '',
      )}${sub.productId ? `&sku=${encodeURIComponent(sub.productId)}` : ''}`;

// "Day 5 of 7": calendar days in the user's timezone, day 1 = start day.
const trialDay = (startedAt: Date, timezone: string, now: Date) => {
  const start = Date.parse(toLocalDate(startedAt, timezone));
  const today = Date.parse(toLocalDate(now, timezone));
  const day = Math.floor((today - start) / DAY_MS) + 1;
  return Math.min(Math.max(day, 1), SUBSCRIPTION_PLAN_CONFIG.trialDays);
};

const summarize = async (sub: TSubscription & { _id: Types.ObjectId }, timezone: string, now: Date) => {
  const premium =
    (PREMIUM_STATUSES as readonly string[]).includes(sub.status) && sub.currentPeriodEnd.getTime() > now.getTime();
  const plan = SUBSCRIPTION_PLAN_FOR(sub.plan);
  // What the user actually pays: the latest charge, else the list price.
  const lastCharge = await Payment.findOne({ subscriptionId: sub._id, type: { $ne: 'refund' } })
    .sort({ occurredAt: -1 })
    .lean();

  return {
    plan: sub.plan,
    status: sub.status,
    store: sub.store,
    isActive: premium,
    autoRenew: sub.autoRenew,
    startedAt: sub.startedAt,
    currentPeriodEnd: sub.currentPeriodEnd,
    // "Renews 12 Oct 2026" vs "Cancels 4 Jan" / "Ended …"
    renewsAt: premium && sub.autoRenew ? sub.currentPeriodEnd : null,
    endsAt: premium && sub.autoRenew ? null : sub.currentPeriodEnd,
    trialEndsAt: sub.trialEndsAt,
    trial:
      sub.status === SUBSCRIPTION_STATUS.TRIAL
        ? {
            day: trialDay(sub.startedAt, timezone, now),
            days: SUBSCRIPTION_PLAN_CONFIG.trialDays,
            endsAt: sub.trialEndsAt ?? sub.currentPeriodEnd,
          }
        : null,
    price: lastCharge
      ? { amountCents: lastCharge.grossCents, currency: lastCharge.currency, period: plan.period }
      : { amountCents: Math.round(plan.price * 100), currency: SUBSCRIPTION_PLAN_CONFIG.currency, period: plan.period },
    environment: sub.environment,
    manageUrl: manageUrl(sub),
  };
};

export type SubscriptionSummary = Awaited<ReturnType<typeof summarize>>;

const timezoneOf = async (userId: Id) =>
  (await User.findById(userId).select('timezone').lean())?.timezone ?? 'UTC';

// Profile: the live subscription (latest-ending), or null.
const getActiveSummary = async (userId: Id, now = new Date()): Promise<SubscriptionSummary | null> => {
  const sub = await Subscription.findOne(liveFilter(userId, now)).sort({ currentPeriodEnd: -1 }).lean();
  return sub ? summarize(sub, await timezoneOf(userId), now) : null;
};

// Subscription screen: the live one, else the most recent (to show
// "Expired"), else null.
const getLatestSummary = async (userId: Id, now = new Date()): Promise<SubscriptionSummary | null> => {
  const sub =
    (await Subscription.findOne(liveFilter(userId, now)).sort({ currentPeriodEnd: -1 }).lean()) ??
    (await Subscription.findOne({ userId }).sort({ currentPeriodEnd: -1 }).lean());
  return sub ? summarize(sub, await timezoneOf(userId), now) : null;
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
  getLatestSummary,
  getLiveProduction,
  manageUrl,
  trialDay,
};
