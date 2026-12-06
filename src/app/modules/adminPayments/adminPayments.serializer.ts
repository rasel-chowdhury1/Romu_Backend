import { Types } from 'mongoose';
import { TPayment } from '../payment/payment.interface';

// One payment row for the Studio (M4 list, M6b CSV). Allow-list: never the
// store transaction id, the subscription id or anything token-like.
export type PaymentDoc = TPayment & {
  _id: Types.ObjectId;
  // $lookup of the live user (name only); empty once the account is gone.
  user?: { _id: Types.ObjectId; name?: string | null }[];
};

export const toAdminPaymentRow = (p: PaymentDoc) => {
  const live = p.user?.[0];
  return {
    id: String(p._id),
    occurredAt: p.occurredAt,
    type: p.type,
    plan: p.plan,
    store: p.store,
    currency: p.currency,
    country: p.country ?? null,
    // Minor units of the row's own currency (D3); refunds are negative.
    grossCents: p.grossCents,
    storeFeeCents: p.storeFeeCents, // estimated
    netCents: p.netCents, // estimated
    customer: {
      userId: live ? String(live._id) : null,
      // The email written at purchase time; kept after the account is deleted.
      email: p.customerEmail ?? null,
      name: live?.name?.trim() || null,
      // The account-delete cascade sets userId to null and keeps the row.
      deleted: !live,
    },
  };
};

export type AdminPaymentRow = ReturnType<typeof toAdminPaymentRow>;
