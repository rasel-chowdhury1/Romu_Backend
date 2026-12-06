import httpStatus from 'http-status';
import AppError from '../../error/AppError';
import { escapeRegex } from '../../utils/escapeRegex';
import { userService } from '../user/user.service';
import { subscriptionService } from '../subscription/subscription.service';
import { User } from '../user/user.model';
import { TUser } from '../user/user.interface';
import { UserStatus } from '../user/user.constants';
import {
  ADMIN_USERS_DEFAULT_LIMIT,
  ADMIN_USERS_DEFAULT_SORT,
  AdminUsersSort,
} from './adminUsers.constants';
import { ADMIN_USER_ROW_FIELDS, toAdminUserRow, toAdminUserSubscription } from './adminUsers.serializer';

// The route validates the query (strict); validateRequest doesn't write
// coerced values back, so numbers still arrive as strings here.
type ListQuery = {
  searchTerm?: string;
  status?: UserStatus;
  sort?: AdminUsersSort;
  page?: number | string;
  limit?: number | string;
};

const listUsers = async (query: ListQuery, now = new Date()) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Number(query.limit) || ADMIN_USERS_DEFAULT_LIMIT;

  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status; // exact match
  const term = query.searchTerm?.trim();
  if (term) {
    const regex = { $regex: escapeRegex(term), $options: 'i' };
    filter.$or = [{ name: regex }, { email: regex }];
  }

  // _id breaks ties so paging is stable.
  const sort = query.sort ?? ADMIN_USERS_DEFAULT_SORT;
  const direction = sort.startsWith('-') ? -1 : 1;
  const field = sort.replace(/^-/, '');

  const [users, total] = await Promise.all([
    User.find(filter)
      .select(ADMIN_USER_ROW_FIELDS)
      .sort({ [field]: direction, _id: direction })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean<TUser[]>(),
    User.countDocuments(filter),
  ]);

  return {
    meta: { page, limit, total, totalPage: Math.ceil(total / limit) },
    data: users.map((u) => toAdminUserRow(u, now)),
  };
};

// Users modal. M3 adds the subscription history, first payment, favourites
// and device; for now: the row + the live production subscription.
const getUser = async (id: string, now = new Date()) => {
  const user = await User.findById(id).select(ADMIN_USER_ROW_FIELDS).lean<TUser>();
  if (!user) throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  const sub = await subscriptionService.getLiveProduction(user._id, now);
  return { ...toAdminUserRow(user, now), subscription: toAdminUserSubscription(sub) };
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
  getUser,
  deleteUser,
};
