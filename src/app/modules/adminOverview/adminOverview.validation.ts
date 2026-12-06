import { z } from 'zod';

// No parameters: the windows are fixed (D1). Anything in the query is a 400.
const getSchema = z.object({
  query: z.object({}).strict(),
});

export const adminOverviewValidation = {
  getSchema,
};
