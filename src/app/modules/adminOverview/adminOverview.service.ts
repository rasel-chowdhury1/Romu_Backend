import { User } from '../user/user.model';

// M1 (users block, D1): verified users only (any status; blocked accounts
// count), joined date = createdAt. Two rolling 30-day windows of whole UTC
// days: "last" = the 30 days ending today (today included, up to now),
// "previous" = the 30 days before that. Trial/subscribed (M3) and earnings
// (M5) get their own blocks later.
export const OVERVIEW_WINDOW_DAYS = 30;

const DAY_MS = 86_400_000;
const VERIFIED = { emailVerifiedAt: { $ne: null } };

const utcDayStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

// Percentage change rounded to 1 decimal; null when there's nothing to compare with.
export const changePercent = (current: number, previous: number) =>
  previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10;

export type OverviewDay = { date: string; newUsers: number; total: number };

const usersBlock = async (now: Date) => {
  const windowStart = new Date(utcDayStart(now).getTime() - (OVERVIEW_WINDOW_DAYS - 1) * DAY_MS);
  const previousStart = new Date(windowStart.getTime() - OVERVIEW_WINDOW_DAYS * DAY_MS);

  const [total, before, perDay] = await Promise.all([
    User.countDocuments({ ...VERIFIED, createdAt: { $lte: now } }),
    User.countDocuments({ ...VERIFIED, createdAt: { $lt: windowStart } }),
    User.aggregate<{ _id: string; count: number }>([
      { $match: { ...VERIFIED, createdAt: { $gte: previousStart, $lte: now } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const counts = new Map(perDay.map((d) => [d._id, d.count]));
  const windowStartKey = dayKey(windowStart);
  const newPrevious30Days = perDay.filter((d) => d._id < windowStartKey).reduce((sum, d) => sum + d.count, 0);

  let running = before;
  const daily: OverviewDay[] = [];
  for (let i = 0; i < OVERVIEW_WINDOW_DAYS; i++) {
    const date = dayKey(new Date(windowStart.getTime() + i * DAY_MS));
    const newUsers = counts.get(date) ?? 0;
    running += newUsers;
    daily.push({ date, newUsers, total: running });
  }
  const newLast30Days = running - before;

  return {
    total,
    newLast30Days,
    newPrevious30Days,
    changePct: changePercent(newLast30Days, newPrevious30Days),
    daily,
  };
};

const getOverview = async (now = new Date()) => ({
  users: await usersBlock(now),
  generatedAt: now.toISOString(),
});

export const adminOverviewService = {
  getOverview,
};
