import { z } from 'zod';
import { Types } from 'mongoose';
import {
  DURATION_FILTERS,
  POPULAR_PAGE_SIZE_DEFAULT,
  POPULAR_PAGE_SIZE_MAX,
} from './appContent.constants';

const objectId = z.string().refine((v) => Types.ObjectId.isValid(v), { message: 'Invalid id' });

const practiceIdSchema = z.object({
  params: z.object({ id: objectId }),
});

const categoryPracticesSchema = z.object({
  params: z.object({ slug: z.string().min(1).max(60) }),
  query: z.object({ duration: z.enum(DURATION_FILTERS).optional() }),
});

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(POPULAR_PAGE_SIZE_MAX).default(POPULAR_PAGE_SIZE_DEFAULT),
});

const popularSchema = z.object({
  query: paginationQuery,
});

export const appContentValidation = {
  practiceIdSchema,
  categoryPracticesSchema,
  popularSchema,
};
