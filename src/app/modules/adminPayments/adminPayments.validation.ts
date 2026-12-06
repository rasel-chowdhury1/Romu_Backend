import { z } from 'zod';
import { STORES } from '../subscription/subscription.constants';
import { PAYMENT_TYPES } from '../payment/payment.constants';
import { currentMonth, EARLIEST_MONTH, MONTH_PATTERN } from '../adminEarnings/earnings.windows';
import { ADMIN_PAYMENTS_MAX_LIMIT, ADMIN_PAYMENTS_SEARCH_MAX } from './adminPayments.constants';

// Same month rules as the earnings summary (M5): UTC, 2020-01 up to now.
const month = z
  .string()
  .regex(MONTH_PATTERN, { message: 'month must be YYYY-MM' })
  .refine((m) => m >= EARLIEST_MONTH, { message: `month must be ${EARLIEST_MONTH} or later` })
  .refine((m) => m <= currentMonth(new Date()), { message: 'month cannot be in the future' });

// Strict: anything not listed is a 400. A repeated parameter arrives as an
// array and fails its string / enum check (400), and so does an operator
// object (`searchTerm[$ne]=`).
const filters = z.object({
  searchTerm: z.string().trim().max(ADMIN_PAYMENTS_SEARCH_MAX).optional(),
  store: z.enum(STORES).optional(),
  type: z.enum(PAYMENT_TYPES).optional(),
  month: month.optional(),
});

const listSchema = z.object({
  query: filters
    .extend({
      page: z.coerce.number().int().min(1).max(10_000).optional(),
      limit: z.coerce.number().int().min(1).max(ADMIN_PAYMENTS_MAX_LIMIT).optional(),
    })
    .strict(),
});

// M6b: the list's filters, no paging (every matching payment).
const exportSchema = z.object({
  query: filters.strict(),
});

export const adminPaymentsValidation = {
  listSchema,
  exportSchema,
};
