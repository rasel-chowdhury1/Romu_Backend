import { z } from 'zod';
import { currentMonth, EARLIEST_MONTH, MONTH_PATTERN } from './earnings.windows';

// `month=YYYY-MM` (UTC), optional: the current month by default. Not before
// 2020-01 and not in the future. Anything else in the query is a 400.
const month = z
  .string()
  .regex(MONTH_PATTERN, { message: 'month must be YYYY-MM' })
  .refine((m) => m >= EARLIEST_MONTH, { message: `month must be ${EARLIEST_MONTH} or later` })
  .refine((m) => m <= currentMonth(new Date()), { message: 'month cannot be in the future' });

const summarySchema = z.object({
  query: z.object({ month: month.optional() }).strict(),
});

export const adminEarningsValidation = {
  summarySchema,
};
