import httpStatus from 'http-status';
import { PipelineStage, Types } from 'mongoose';
import AppError from '../../error/AppError';
import { escapeRegex } from '../../utils/escapeRegex';
import { userService } from '../user/user.service';
import { subscriptionService } from '../subscription/subscription.service';
import { Subscription } from '../subscription/subscription.model';
import { Payment } from '../payment/payment.model';
import { Favorite } from '../favorite/favorite.model';
import { UserDevice } from '../userDevice/userDevice.model';
import { User } from '../user/user.model';
import { TUser } from '../user/user.interface';
import { UserStatus } from '../user/user.constants';
import { utcDayStart } from '../adminOverview/adminOverview.service';
import {
  ADMIN_USERS_DEFAULT_LIMIT,
  ADMIN_USERS_DEFAULT_SORT,
  AdminUserJoined,
  AdminUserPlanFilter,
  AdminUsersSort,
} from './adminUsers.constants';
import {
  ADMIN_USER_ROW_FIELDS,
  toAdminDevice,
  toAdminFirstPayment,
  toAdminUserListRow,
  toAdminUserSubscription,
} from './adminUsers.serializer';
import { countUsersByStatus, currentSubscriptionStages, SubscriptionFields } from './adminUsers.subscription';
import { parseStatusList } from './adminUsers.validation';

// The route validates the query (strict); validateRequest doesn't write
// coerced values back, so numbers still arrive as strings here.
type ListQuery = {
  searchTerm?: string;
  status?: UserStatus;
  plan?: AdminUserPlanFilter;
  subscriptionStatus?: string; // comma list, validated
  joined?: AdminUserJoined;
  sort?: AdminUsersSort;
  page?: number | string;
  limit?: number | string;
};

type UserRow = TUser & SubscriptionFields;

const DAY_MS = 86_400_000;
export const ROW_PROJECTION: PipelineStage.Project = {
  $project: Object.fromEntries(ADMIN_USER_ROW_FIELDS.split(' ').map((f) => [f, 1])),
};

// Start of the joined window, in whole UTC days like the Overview (D1):
// "last 30 days" = today and the 29 days before it.
export const joinedSince = (joined: AdminUserJoined, now: Date) => {
  if (joined === 'year') return new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const days = joined === '30d' ? 30 : 90;
  return new Date(utcDayStart(now).getTime() - (days - 1) * DAY_MS);
};

// The list's filters and sort, shared with the CSV export (M6a) so "Export"
// returns exactly what the list shows. `match` applies to users before the
// subscription lookup, `subMatch` after it (empty = no subscription filter).
export type UserFilterQuery = Omit<ListQuery, 'page' | 'limit'>;

export const buildUserQuery = (query: UserFilterQuery, now: Date) => {
  const match: Record<string, unknown> = {};
  if (query.status) match.status = query.status; // exact match
  const term = query.searchTerm?.trim();
  if (term) {
    const regex = { $regex: escapeRegex(term), $options: 'i' };
    match.$or = [{ name: regex }, { email: regex }];
  }
  if (query.joined) match.createdAt = { $gte: joinedSince(query.joined, now) };

  const subMatch: Record<string, unknown> = {};
  if (query.subscriptionStatus) subMatch.subscriptionStatus = { $in: parseStatusList(query.subscriptionStatus) };
  if (query.plan) subMatch.plan = query.plan;

  const sort = query.sort ?? ADMIN_USERS_DEFAULT_SORT;
  const direction = sort.startsWith('-') ? -1 : 1;
  const field = sort.replace(/^-/, '');
  const sortStage: PipelineStage.Sort = { $sort: { [field]: direction, _id: direction } };
  return { match, subMatch, sortStage };
};

// M3. One aggregation for every filter. Without a subscription filter the
// lookup runs for the page only (sort + skip + limit first, as find() did);
// with one, it runs per matching user, then the page is cut. Same sort keys
// and _id tie-break as before, so paging stays stable.
const listUsers = async (query: ListQuery, now = new Date()) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Number(query.limit) || ADMIN_USERS_DEFAULT_LIMIT;
  const skip = (page - 1) * limit;

  const { match, subMatch, sortStage } = buildUserQuery(query, now);
  const lookup = currentSubscriptionStages(now);

  let users: UserRow[];
  let total: number;
  if (!Object.keys(subMatch).length) {
    [users, total] = await Promise.all([
      User.aggregate<UserRow>([{ $match: match }, sortStage, { $skip: skip }, { $limit: limit }, ROW_PROJECTION, ...lookup])
        .allowDiskUse(true),
      User.countDocuments(match),
    ]);
  } else {
    const [rows, counted] = await Promise.all([
      User.aggregate<UserRow>([
        { $match: match },
        sortStage,
        ROW_PROJECTION,
        ...lookup,
        { $match: subMatch },
        { $skip: skip },
        { $limit: limit },
      ]).allowDiskUse(true),
      User.aggregate<{ total: number }>([
        { $match: match },
        { $project: { status: 1 } },
        ...lookup,
        { $match: subMatch },
        { $count: 'total' },
      ]),
    ]);
    users = rows;
    total = counted[0]?.total ?? 0;
  }

  return {
    meta: { page, limit, total, totalPage: Math.ceil(total / limit) },
    data: users.map((u) => toAdminUserListRow(u, now)),
  };
};

// GET /admin/users/counts: every user, filters ignored (the status cards).
const countUsers = (now = new Date()) => countUsersByStatus({}, now);

// Users modal: the row (with its current subscription), first charge,
// favourites, last device and the D2 sandbox badge. `subscription` stays the
// live production one, for the D5 delete warning.
const getUser = async (id: string, now = new Date()) => {
  const [user] = await User.aggregate<UserRow>([
    { $match: { _id: new Types.ObjectId(id) } },
    ROW_PROJECTION,
    ...currentSubscriptionStages(now),
  ]);
  if (!user) throw new AppError(httpStatus.NOT_FOUND, 'User not found');

  const userId = user._id;
  const [live, firstPayment, favouritesCount, lastDevice, sandbox] = await Promise.all([
    subscriptionService.getLiveProduction(userId, now),
    Payment.findOne({ userId, environment: 'production', type: { $ne: 'refund' } })
      .sort({ occurredAt: 1 })
      .select('occurredAt grossCents currency store plan')
      .lean(),
    Favorite.countDocuments({ userId }),
    UserDevice.findOne({ userId }).sort({ lastSeenAt: -1 }).select('platform model osVersion appVersion lastSeenAt').lean(),
    Subscription.exists({ userId, environment: 'sandbox' }),
  ]);

  return {
    ...toAdminUserListRow(user, now, { detail: true }),
    subscription: toAdminUserSubscription(live),
    firstPayment: toAdminFirstPayment(firstPayment),
    favouritesCount,
    lastDevice: toAdminDevice(lastDevice),
    hasSandboxSubscription: Boolean(sandbox),
  };
};

// M7. Hard delete through the account cascade, audited (D4 name snapshot).
// The store subscription isn't cancelled (we can't): the response says
// whether one is still renewing, as DELETE /users/me does (D5).
const deleteUser = async (id: string, adminId: string, now = new Date()) => {
  const sub = await subscriptionService.getLiveProduction(id, now);
  await userService.deleteAccount(id, { adminId });
  return { id, subscription: toAdminUserSubscription(sub) };
};

export const adminUsersService = {
  listUsers,
  countUsers,
  getUser,
  deleteUser,
};
