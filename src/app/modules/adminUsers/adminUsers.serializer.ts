import { toPublicMediaUrl } from '../../storage';
import { TUser } from '../user/user.interface';
import { effectiveCurrentStreak } from '../practiceSession/streak';
import { TSubscription } from '../subscription/subscription.interface';
import { subscriptionService } from '../subscription/subscription.service';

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
