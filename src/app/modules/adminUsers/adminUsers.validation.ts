import { z } from 'zod';
import { objectIdSchema } from '../../utils/objectId';
import { USER_STATUS } from '../user/user.constants';
import {
  ADMIN_USER_JOINED,
  ADMIN_USER_PLAN_FILTERS,
  ADMIN_USER_SUBSCRIPTION_STATUSES,
  ADMIN_USERS_MAX_LIMIT,
  ADMIN_USERS_SEARCH_MAX,
  ADMIN_USERS_SORTS,
} from './adminUsers.constants';

const status = z.enum([USER_STATUS.ACTIVE, USER_STATUS.BLOCKED]);

// `subscriptionStatus=expired,cancels`: 1–5 known values, no duplicates.
export const parseStatusList = (value: string) => value.split(',').map((s) => s.trim());
const subscriptionStatusList = z
  .string()
  .trim()
  .max(100)
  .refine((v) => parseStatusList(v).every((s) => (ADMIN_USER_SUBSCRIPTION_STATUSES as readonly string[]).includes(s)), {
    message: `Each value must be one of: ${ADMIN_USER_SUBSCRIPTION_STATUSES.join(', ')}`,
  })
  .refine((v) => new Set(parseStatusList(v)).size === parseStatusList(v).length, { message: 'Duplicate value' });

// Strict: no caller-chosen projections (`fields`), no filters on other user
// fields and no operator objects (`email[$ne]=`): anything else is a 400.
const listSchema = z.object({
  query: z
    .object({
      searchTerm: z.string().trim().max(ADMIN_USERS_SEARCH_MAX).optional(),
      status: status.optional(),
      // M3
      plan: z.enum(ADMIN_USER_PLAN_FILTERS).optional(),
      subscriptionStatus: subscriptionStatusList.optional(),
      joined: z.enum(ADMIN_USER_JOINED).optional(),
      sort: z.enum(ADMIN_USERS_SORTS).optional(),
      page: z.coerce.number().int().min(1).max(10_000).optional(),
      limit: z.coerce.number().int().min(1).max(ADMIN_USERS_MAX_LIMIT).optional(),
    })
    .strict(),
});

// M6a: the list's filters and sort, no paging (the whole filtered result).
const exportSchema = z.object({
  query: listSchema.shape.query.omit({ page: true, limit: true }).strict(),
});

// GET /admin/users/counts takes no parameters.
const countsSchema = z.object({
  query: z.object({}).strict(),
});

const updateStatusSchema = z.object({
  params: z.object({ id: objectIdSchema }),
  body: z.object({ status }).strict(),
});

const idSchema = z.object({
  params: z.object({ id: objectIdSchema }),
});

export const adminUsersValidation = {
  listSchema,
  countsSchema,
  exportSchema,
  idSchema,
  updateStatusSchema,
};
