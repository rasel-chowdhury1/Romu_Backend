import { toPublicMediaUrl } from '../../storage';
import { TUser } from '../user/user.interface';
import { effectiveCurrentStreak } from '../practiceSession/streak';
import { TSubscription } from '../subscription/subscription.interface';
import { subscriptionService } from '../subscription/subscription.service';
import { SUBSCRIPTION_PLAN_CONFIG, SUBSCRIPTION_STATUS } from '../subscription/subscription.constants';
import { TPayment } from '../payment/payment.interface';
import { TUserDevice } from '../userDevice/userDevice.interface';
import { CurrentSubscriptionDoc, SubscriptionFields } from './adminUsers.subscription';

// One row of the Studio Users table. An allow-list: never add password,
// appAccountToken, socialAccounts or notificationPreferences here.
export const ADMIN_USER_ROW_FIELDS =
  'name email emailVerifiedAt avatarUrl language timezone country onboardingGoal status blockedAt lastActiveAt createdAt stats';

type UserRowDoc = Pick<
  TUser,
  | '_id'
  | 'createdAt'
  | 'name'
  | 'email'
  | 'emailVerifiedAt'
  | 'avatarUrl'
  | 'language'
  | 'timezone'
  | 'country'
  | 'onboardingGoal'
  | 'status'
  | 'blockedAt'
  | 'lastActiveAt'
  | 'stats'
>;

// stats.currentStreak is the effective streak (0 once a day was missed), as in the app.
export const toAdminUserRow = (u: UserRowDoc, now = new Date()) => ({
  id: u._id.toString(),
  name: u.name ?? '',
  email: u.email,
  emailVerifiedAt: u.emailVerifiedAt ?? null,
  avatarUrl: toPublicMediaUrl(u.avatarUrl),
  language: u.language,
  timezone: u.timezone,
  country: u.country ?? null,
  onboardingGoal: u.onboardingGoal ?? null,
  status: u.status,
  blockedAt: u.blockedAt ?? null,
  lastActiveAt: u.lastActiveAt ?? null,
  createdAt: u.createdAt ?? null,
  stats: {
    currentStreak: effectiveCurrentStreak(u.stats, u.timezone, now),
    bestStreak: u.stats?.bestStreak ?? 0,
    lastPracticeDate: u.stats?.lastPracticeDate ?? null,
    totalSessions: u.stats?.totalSessions ?? 0,
    totalSeconds: u.stats?.totalSeconds ?? 0,
  },
});

// M3: the current subscription (adminUsers.subscription.ts), live or ended.
// renewsAt while it's live and auto-renews, else endsAt ("Cancels 4 Jan" /
// "Ended 2 Sep"). The detail adds productId, startedAt, cancelledAt, manageUrl.
export const toAdminCurrentSubscription = (
  sub: CurrentSubscriptionDoc | null | undefined,
  timezone: string,
  now = new Date(),
  { detail = false } = {},
) => {
  if (!sub) return null;
  const renews = sub.isLive && sub.autoRenew;
  const row = {
    plan: sub.plan,
    store: sub.store,
    status: sub.status,
    isLive: sub.isLive,
    autoRenew: sub.autoRenew,
    renewsAt: renews ? sub.currentPeriodEnd : null,
    endsAt: renews ? null : sub.currentPeriodEnd,
    trialEndsAt: sub.trialEndsAt ?? null,
    // "Day 5 of 7" in the user's timezone, as in the app.
    trial:
      sub.isLive && sub.status === SUBSCRIPTION_STATUS.TRIAL
        ? {
            day: subscriptionService.trialDay(sub.startedAt, timezone, now),
            days: SUBSCRIPTION_PLAN_CONFIG.trialDays,
            endsAt: sub.trialEndsAt ?? sub.currentPeriodEnd,
          }
        : null,
  };
  if (!detail) return row;
  return {
    ...row,
    productId: sub.productId ?? null,
    startedAt: sub.startedAt,
    cancelledAt: sub.cancelledAt ?? null,
    manageUrl: subscriptionService.manageUrl(sub),
  };
};

// A list row: the user row plus its Studio status, plan and current subscription.
export const toAdminUserListRow = (u: UserRowDoc & SubscriptionFields, now = new Date(), { detail = false } = {}) => ({
  ...toAdminUserRow(u, now),
  subscriptionStatus: u.subscriptionStatus,
  plan: u.plan ?? null,
  currentSubscription: toAdminCurrentSubscription(u.currentSubscription, u.timezone, now, { detail }),
});

// Users modal "First charge": the earliest production charge (no refunds).
export const toAdminFirstPayment = (
  p: Pick<TPayment, 'occurredAt' | 'grossCents' | 'currency' | 'store' | 'plan'> | null,
) =>
  p ? { occurredAt: p.occurredAt, grossCents: p.grossCents, currency: p.currency, store: p.store, plan: p.plan } : null;

// Users modal device row. Never the push token.
export const toAdminDevice = (
  d: Pick<TUserDevice, 'platform' | 'model' | 'osVersion' | 'appVersion' | 'lastSeenAt'> | null,
) =>
  d
    ? {
        platform: d.platform,
        model: d.model ?? null,
        osVersion: d.osVersion ?? null,
        appVersion: d.appVersion ?? null,
        lastSeenAt: d.lastSeenAt ?? null,
      }
    : null;

type SubscriptionDoc = Pick<
  TSubscription,
  'store' | 'plan' | 'status' | 'autoRenew' | 'currentPeriodEnd' | 'trialEndsAt' | 'productId'
>;

// The user's live production subscription (D2: sandbox is never shown here).
// renewsAt is set only while auto-renew is on: deleting the account doesn't
// cancel it, so the Studio warns before a delete (D5).
export const toAdminUserSubscription = (sub: SubscriptionDoc | null) =>
  sub
    ? {
        store: sub.store,
        plan: sub.plan,
        status: sub.status,
        autoRenew: sub.autoRenew,
        renewsAt: sub.autoRenew ? sub.currentPeriodEnd : null,
        currentPeriodEnd: sub.currentPeriodEnd,
        trialEndsAt: sub.trialEndsAt ?? null,
        manageUrl: subscriptionService.manageUrl(sub),
      }
    : null;
