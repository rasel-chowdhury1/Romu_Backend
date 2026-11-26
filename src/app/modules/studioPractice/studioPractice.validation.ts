import { z } from 'zod';
import { objectIdSchema } from '../../utils/objectId';
import {
  BREATHING_SUBTITLE_MAX,
  MEDITATION_STYLES,
  NARRATOR_NAME_MAX,
  PRACTICE_DESCRIPTION_MAX,
  PRACTICE_STATUS,
  PRACTICE_TITLE_MAX,
  PRACTICE_TYPE,
} from '../practice/practice.constants';
import { BULK_ACTIONS, BULK_MAX_IDS, STATUS_FILTERS } from './studioPractice.constants';

const title = z.string().trim().min(1, { message: 'Title is required' }).max(PRACTICE_TITLE_MAX);
const description = z.string().trim().max(PRACTICE_DESCRIPTION_MAX);
const status = z.enum([PRACTICE_STATUS.DRAFT, PRACTICE_STATUS.PUBLISHED]);
const phase = (min: number) => z.number().int().min(min).max(60);

// Shared by both types
const common = {
  title,
  description: description.optional(),
  status: status.optional(),
  isFeatured: z.boolean().optional(),
  isRecommended: z.boolean().optional(),
};

const meditationFields = {
  categoryId: objectIdSchema,
  narratorName: z.string().trim().max(NARRATOR_NAME_MAX).optional(),
  style: z.enum(MEDITATION_STYLES).optional(),
};

// Inhale and exhale at least 1 s; holds 0 (skip) or more.
const breathingFields = {
  subtitle: z.string().trim().max(BREATHING_SUBTITLE_MAX).optional(),
  inhaleSec: phase(1),
  holdInSec: phase(0).optional(),
  exhaleSec: phase(1),
  holdOutSec: phase(0).optional(),
};

const createSchema = z.object({
  body: z.discriminatedUnion('type', [
    z.object({ type: z.literal(PRACTICE_TYPE.MEDITATION), ...common, ...meditationFields }).strict(),
    z.object({ type: z.literal(PRACTICE_TYPE.BREATHING), ...common, ...breathingFields }).strict(),
  ]),
});

// Type-specific fields are checked against the practice's type in the service.
const updateSchema = z.object({
  params: z.object({ id: objectIdSchema }),
  body: z
    .object({
      title: title.optional(),
      description: description.optional(),
      status: status.optional(),
      isFeatured: z.boolean().optional(),
      isRecommended: z.boolean().optional(),
      categoryId: objectIdSchema.optional(),
      narratorName: meditationFields.narratorName,
      style: meditationFields.style,
      subtitle: breathingFields.subtitle,
      inhaleSec: phase(1).optional(),
      holdInSec: phase(0).optional(),
      exhaleSec: phase(1).optional(),
      holdOutSec: phase(0).optional(),
    })
    .strict()
    .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' }),
});

const listSchema = z.object({
  query: z.object({
    type: z.enum([PRACTICE_TYPE.MEDITATION, PRACTICE_TYPE.BREATHING]).optional(),
    search: z.string().trim().max(100).optional(),
    categoryId: objectIdSchema.optional(),
    status: z.enum(STATUS_FILTERS).optional(),
    page: z.coerce.number().int().min(1).max(10_000).optional(),
  }),
});

const idSchema = z.object({ params: z.object({ id: objectIdSchema }) });

const bulkSchema = z.object({
  body: z
    .object({
      action: z.enum(BULK_ACTIONS),
      ids: z.array(objectIdSchema).min(1).max(BULK_MAX_IDS),
    })
    .strict(),
});

export const studioPracticeValidation = {
  createSchema,
  updateSchema,
  listSchema,
  idSchema,
  bulkSchema,
};
