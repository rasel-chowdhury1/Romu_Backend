// M5 month windows, pure (UTC). A month is 'YYYY-MM'.
// - A past month is compared with the whole previous month.
// - The current month runs from its 1st to `now` and is compared with the
//   same elapsed time of the previous month (owner, 2026-12-06), capped at
//   that month's end (Mar 31 → all of February).
// Every window is half-open [from, to).

export type MonthKey = string;
export type EarningsWindow = { month: MonthKey; from: Date; to: Date; partial: boolean };

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export const EARLIEST_MONTH = '2020-01';

export const monthStart = (month: MonthKey) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1));
};

export const monthKey = (d: Date): MonthKey => d.toISOString().slice(0, 7);

// `shift` whole months from the month's 1st (negative = earlier).
export const addMonths = (month: MonthKey, shift: number) => {
  const start = monthStart(month);
  return monthKey(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + shift, 1)));
};

export const currentMonth = (now: Date) => monthKey(now);

export const earningsWindows = (month: MonthKey, now: Date) => {
  const from = monthStart(month);
  const nextStart = monthStart(addMonths(month, 1));
  const previousMonth = addMonths(month, -1);
  const previousFrom = monthStart(previousMonth);
  const isCurrent = month === currentMonth(now);

  if (!isCurrent) {
    return {
      isCurrentMonth: false,
      selected: { month, from, to: nextStart, partial: false } as EarningsWindow,
      previous: { month: previousMonth, from: previousFrom, to: from, partial: false } as EarningsWindow,
    };
  }

  // Up to and including `now`: the half-open end is 1 ms later.
  const to = new Date(now.getTime() + 1);
  const elapsed = to.getTime() - from.getTime();
  const previousTo = new Date(Math.min(previousFrom.getTime() + elapsed, from.getTime()));
  return {
    isCurrentMonth: true,
    selected: { month, from, to, partial: true } as EarningsWindow,
    previous: { month: previousMonth, from: previousFrom, to: previousTo, partial: previousTo < from } as EarningsWindow,
  };
};
