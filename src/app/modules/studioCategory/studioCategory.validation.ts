import { z } from 'zod';
import { objectIdSchema } from '../../utils/objectId';
import { CATEGORY_DESCRIPTION_MAX, CATEGORY_NAME_MAX, HEX_COLOR_REGEX } from '../category/category.constants';

const name = z.string().trim().min(1, { message: 'Name is required' }).max(CATEGORY_NAME_MAX);
const fields = {
  description: z.string().trim().max(CATEGORY_DESCRIPTION_MAX).optional(),
  color: z.string().regex(HEX_COLOR_REGEX, { message: 'Colour must look like #E3EEEA' }).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
};

const id = z.object({ id: objectIdSchema });

export const studioCategoryValidation = {
  createSchema: z.object({ body: z.object({ name, ...fields }).strict() }),
  updateSchema: z.object({
    params: id,
    body: z
      .object({ name: name.optional(), ...fields })
      .strict()
      .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' }),
  }),
  idSchema: z.object({ params: id }),
  moveAndDeleteSchema: z.object({
    params: id,
    body: z.object({ targetCategoryId: objectIdSchema }).strict(),
  }),
};
