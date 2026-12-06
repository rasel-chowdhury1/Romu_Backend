import { z } from 'zod';
import { objectIdSchema } from '../../utils/objectId';
import { USER_STATUS } from '../user/user.constants';
import {
  ADMIN_USERS_MAX_LIMIT,
  ADMIN_USERS_SEARCH_MAX,
  ADMIN_USERS_SORTS,
} from './adminUsers.constants';

const status = z.enum([USER_STATUS.ACTIVE, USER_STATUS.BLOCKED]);

// Strict: no caller-chosen projections (`fields`), no filters on other user
// fields and no operator objects (`email[$ne]=`): anything else is a 400.
const listSchema = z.object({
  query: z
    .object({
      searchTerm: z.string().trim().max(ADMIN_USERS_SEARCH_MAX).optional(),
      status: status.optional(),
      sort: z.enum(ADMIN_USERS_SORTS).optional(),
      page: z.coerce.number().int().min(1).max(10_000).optional(),
      limit: z.coerce.number().int().min(1).max(ADMIN_USERS_MAX_LIMIT).optional(),
    })
    .strict(),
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
  idSchema,
  updateStatusSchema,
};
