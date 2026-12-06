// Percentage change rounded to 1 decimal; null when there's nothing to compare with.
export const changePercent = (current: number, previous: number) =>
  previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10;
