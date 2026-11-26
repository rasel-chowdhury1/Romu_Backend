import { Payment } from './payment.model';

// Earnings (admin Earnings page, later phase): production payments only;
// sandbox / test purchases never count. Store fees are estimates
// (STORE_FEE_RATE); real payouts come from the stores' financial reports.
const earningsSummary = async ({ from, to }: { from: Date; to: Date }) => {
  const rows = await Payment.aggregate<{
    _id: string;
    grossCents: number;
    storeFeeCents: number;
    netCents: number;
    payments: number;
    refunds: number;
  }>([
    { $match: { environment: 'production', occurredAt: { $gte: from, $lt: to } } },
    {
      $group: {
        _id: '$currency',
        grossCents: { $sum: '$grossCents' },
        storeFeeCents: { $sum: '$storeFeeCents' },
        netCents: { $sum: '$netCents' },
        payments: { $sum: { $cond: [{ $eq: ['$type', 'refund'] }, 0, 1] } },
        refunds: { $sum: { $cond: [{ $eq: ['$type', 'refund'] }, 1, 0] } },
      },
    },
    { $sort: { _id: 1 } },
  ]);
  return rows.map(({ _id, ...totals }) => ({ currency: _id, ...totals }));
};

export const paymentService = {
  earningsSummary,
};
