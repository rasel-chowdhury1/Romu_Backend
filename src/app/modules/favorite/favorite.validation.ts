import { z } from 'zod';
import { Types } from 'mongoose';
import { PRACTICE_TYPE } from '../practice/practice.constants';

const practiceParams = z.object({
  params: z.object({
    practiceId: z.string().refine((v) => Types.ObjectId.isValid(v), { message: 'Invalid id' }),
  }),
});

const listSchema = z.object({
  query: z.object({
    type: z.enum([PRACTICE_TYPE.MEDITATION, PRACTICE_TYPE.BREATHING]).optional(),
  }),
});

export const favoriteValidation = {
  practiceParams,
  listSchema,
};
