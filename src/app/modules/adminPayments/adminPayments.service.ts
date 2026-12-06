import { PipelineStage } from 'mongoose';
import { escapeRegex } from '../../utils/escapeRegex';
import { Payment } from '../payment/payment.model';
import { PaymentType } from '../payment/payment.constants';
import { Store } from '../subscription/subscription.constants';
import { addMonths, monthStart } from '../adminEarnings/earnings.windows';
import { ADMIN_PAYMENTS_DEFAULT_LIMIT } from './adminPayments.constants';
import { PaymentDoc, toAdminPaymentRow } from './adminPayments.serializer';

// M4: production payments only (D2), each in its own currency (D3), newest
// first. The list and the CSV (M6b) share buildPaymentQuery, so they can't
// drift apart.
export type PaymentFilterQuery = {
  searchTerm?: string;
  store?: Store;
  type?: PaymentType;
  month?: string; // YYYY-MM, UTC
};

type ListQuery = PaymentFilterQuery & { page?: number | string; limit?: number | string };

export const PAYMENT_SORT = { occurredAt: -1, _id: -1 } as const;

export const buildPaymentQuery = (query: PaymentFilterQuery) => {
  const match: Record<string, unknown> = { environment: 'production' };
  const term = query.searchTerm?.trim();
  if (term) match.customerEmail = { $regex: escapeRegex(term), $options: 'i' };
  if (query.store) match.store = query.store;
  if (query.type) match.type = query.type;
  if (query.month) match.occurredAt = { $gte: monthStart(query.month), $lt: monthStart(addMonths(query.month, 1)) };
  return match;
};

// The live user's name only (the email shown is the payment's own copy).
export const USER_LOOKUP: PipelineStage.Lookup = {
  $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'user', pipeline: [{ $project: { name: 1 } }] },
};

const listPayments = async (query: ListQuery) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Number(query.limit) || ADMIN_PAYMENTS_DEFAULT_LIMIT;
  const match = buildPaymentQuery(query);

  const [docs, total] = await Promise.all([
    Payment.aggregate<PaymentDoc>([
      { $match: match },
      { $sort: PAYMENT_SORT },
      { $skip: (page - 1) * limit },
      { $limit: limit },
      USER_LOOKUP,
    ]),
    Payment.countDocuments(match),
  ]);

  return {
    meta: { page, limit, total, totalPage: Math.ceil(total / limit) },
    data: docs.map(toAdminPaymentRow),
  };
};

export const adminPaymentsService = {
  listPayments,
};
