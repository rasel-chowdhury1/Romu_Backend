import config from '../../config';
import { Payment } from '../payment/payment.model';
import { PaymentType } from '../payment/payment.constants';
import { changePercent } from '../../utils/changePercent';
import {
  addMonths,
  currentMonth,
  earningsWindows,
  EarningsWindow,
  monthKey,
  monthStart,
  MonthKey,
} from './earnings.windows';

// M5 earnings (Content Studio, owner only). Rules (API.md "Earnings summary"):
// - production payments only (D2): sandbox rows never count;
// - per currency, no FX (D3): the € cards read `eur`, every other currency
//   gets its own totals in `otherCurrencies`;
// - charges = new + renewal rows; refunds are stored negative and stay
//   negative; gross / est. fees / est. net include the refunds;
// - store fees are the estimate written on each row (STORE_FEE_RATE at the
//   time); real payouts come from the stores' reports;
// - months are UTC (earnings.windows.ts).

export const EUR = 'EUR';
const PRODUCTION = 'production';

type Bucket = { count: number; grossCents: number };
export type EarningsTotals = {
  grossCents: number;
  storeFeeCents: number;
  netCents: number;
  payments: number; // charges only (new + renewal)
  new: Bucket;
  renewals: Bucket;
  refunds: Bucket; // grossCents ≤ 0
};

const emptyTotals = (): EarningsTotals => ({
  grossCents: 0,
  storeFeeCents: 0,
  netCents: 0,
  payments: 0,
  new: { count: 0, grossCents: 0 },
  renewals: { count: 0, grossCents: 0 },
  refunds: { count: 0, grossCents: 0 },
});

const BUCKET: Record<PaymentType, 'new' | 'renewals' | 'refunds'> = {
  new: 'new',
  renewal: 'renewals',
  refund: 'refunds',
};

type Period = 'current' | 'previous';
type Row = {
  _id: { period: Period; currency: string; type: PaymentType };
  count: number;
  grossCents: number;
  storeFeeCents: number;
  netCents: number;
};

const inWindow = (w: EarningsWindow) => ({ occurredAt: { $gte: w.from, $lt: w.to } });

// One aggregation for both windows: rows grouped by window, currency and type.
// The previous window can end before the selected one starts (current month
// compared with the same elapsed days), hence the $or.
const sumWindows = (selected: EarningsWindow, previous: EarningsWindow) =>
  Payment.aggregate<Row>([
    { $match: { environment: PRODUCTION, $or: [inWindow(previous), inWindow(selected)] } },
    {
      $group: {
        _id: {
          period: { $cond: [{ $gte: ['$occurredAt', selected.from] }, 'current', 'previous'] },
          currency: '$currency',
          type: '$type',
        },
        count: { $sum: 1 },
        grossCents: { $sum: '$grossCents' },
        storeFeeCents: { $sum: '$storeFeeCents' },
        netCents: { $sum: '$netCents' },
      },
    },
  ]);

// currency → { current, previous }
const toTotals = (rows: Row[]) => {
  const byCurrency = new Map<string, Record<Period, EarningsTotals>>();
  for (const row of rows) {
    const { period, currency, type } = row._id;
    if (!byCurrency.has(currency)) byCurrency.set(currency, { current: emptyTotals(), previous: emptyTotals() });
    const t = byCurrency.get(currency)![period];
    t.grossCents += row.grossCents;
    t.storeFeeCents += row.storeFeeCents;
    t.netCents += row.netCents;
    const bucket = t[BUCKET[type]];
    bucket.count += row.count;
    bucket.grossCents += row.grossCents;
    if (type !== 'refund') t.payments += row.count;
  }
  return byCurrency;
};

const windowJson = (w: EarningsWindow) => ({
  month: w.month,
  from: w.from.toISOString(),
  to: w.to.toISOString(), // exclusive
  partial: w.partial,
});

// Earliest production payment month, for the month picker.
const firstPaymentMonth = async () => {
  const first = await Payment.findOne({ environment: PRODUCTION }).sort({ occurredAt: 1 }).select('occurredAt').lean();
  return first ? monthKey(first.occurredAt) : null;
};

const getSummary = async ({ month }: { month?: MonthKey } = {}, now = new Date()) => {
  const selectedMonth = month ?? currentMonth(now);
  const { isCurrentMonth, selected, previous } = earningsWindows(selectedMonth, now);
  const [rows, firstMonth] = await Promise.all([sumWindows(selected, previous), firstPaymentMonth()]);

  const totals = toTotals(rows);
  const eur = totals.get(EUR) ?? { current: emptyTotals(), previous: emptyTotals() };
  const otherCurrencies = [...totals.entries()]
    .filter(([currency]) => currency !== EUR)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, t]) => ({ currency, ...t }));

  return {
    month: selectedMonth,
    isCurrentMonth,
    range: windowJson(selected),
    previous: windowJson(previous),
    feeRate: config.billing.storeFeeRate,
    eur: {
      ...eur,
      change: {
        netPct: changePercent(eur.current.netCents, eur.previous.netCents),
        grossPct: changePercent(eur.current.grossCents, eur.previous.grossCents),
        paymentsDiff: eur.current.payments - eur.previous.payments,
      },
    },
    otherCurrencies,
    firstMonth,
  };
};

export const OVERVIEW_MONTHS = 12;

// Overview Earnings card (M1): the current UTC month to date in EUR, compared
// with the same elapsed time of the previous month (the summary's rule), and
// the EUR est. net of the last 12 months for the sparkline.
const overviewBlock = async (now = new Date()) => {
  const month = currentMonth(now);
  const { selected, previous } = earningsWindows(month, now);
  const firstMonth = addMonths(month, -(OVERVIEW_MONTHS - 1));

  const [rows, perMonth] = await Promise.all([
    sumWindows(selected, previous),
    Payment.aggregate<{ _id: string; netCents: number }>([
      { $match: { environment: PRODUCTION, currency: EUR, occurredAt: { $gte: monthStart(firstMonth), $lt: selected.to } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$occurredAt', timezone: 'UTC' } },
          netCents: { $sum: '$netCents' },
        },
      },
    ]),
  ]);

  const totals = toTotals(rows);
  const eur = totals.get(EUR) ?? { current: emptyTotals(), previous: emptyTotals() };
  const nets = new Map(perMonth.map((m) => [m._id, m.netCents]));

  return {
    month,
    partial: true,
    previous: windowJson(previous),
    netCents: eur.current.netCents,
    previousNetCents: eur.previous.netCents,
    changePct: changePercent(eur.current.netCents, eur.previous.netCents),
    monthly: Array.from({ length: OVERVIEW_MONTHS }, (_, i) => {
      const key = addMonths(firstMonth, i);
      return { month: key, netCents: nets.get(key) ?? 0 };
    }),
    // Currencies other than EUR with payments this month (shown on the Earnings page).
    otherCurrencyCount: [...totals.entries()].filter(
      ([currency, t]) => currency !== EUR && (t.current.payments > 0 || t.current.refunds.count > 0),
    ).length,
  };
};

export const adminEarningsService = {
  getSummary,
  overviewBlock,
};
