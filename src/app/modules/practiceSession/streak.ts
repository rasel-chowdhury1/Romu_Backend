// Calendar-day maths for streaks. Days are 'YYYY-MM-DD' strings in the user's
// timezone; arithmetic is done on UTC midnights so DST never shifts a day.

const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEKDAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

const isValidTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

// The calendar day `date` falls on in `timezone` (falls back to UTC).
export const toLocalDate = (date: Date, timezone = 'UTC'): string => {
  const timeZone = isValidTimezone(timezone) ? timezone : 'UTC';
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
};

const toUtcMidnight = (localDate: string) => {
  const [y, m, d] = localDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

export const addDays = (localDate: string, days: number) =>
  new Date(toUtcMidnight(localDate) + days * DAY_MS).toISOString().slice(0, 10);

// 0 = Monday … 6 = Sunday
export const weekdayIndex = (localDate: string) => (new Date(toUtcMidnight(localDate)).getUTCDay() + 6) % 7;

// Distinct completed days → streak numbers.
//   current: consecutive days ending at the latest day
//   longest: longest consecutive run anywhere in the history
export const computeStreaks = (localDates: string[]) => {
  const days = [...new Set(localDates.filter(Boolean))].sort(); // ascending
  if (!days.length) return { latest: null as string | null, current: 0, longest: 0 };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i++) {
    run = addDays(days[i - 1], 1) === days[i] ? run + 1 : 1;
    longest = Math.max(longest, run);
  }

  // `run` is now the run ending at the last (latest) day.
  return { latest: days[days.length - 1], current: run, longest };
};

// Read rule: a streak is alive only if the last practice day is today or
// yesterday in the user's timezone. Never show a broken streak as alive.
export const effectiveCurrentStreak = (
  stats: { currentStreak?: number; lastPracticeDate?: string | null } | undefined,
  timezone: string | undefined,
  now = new Date(),
) => {
  if (!stats?.lastPracticeDate || !stats.currentStreak) return 0;
  const today = toLocalDate(now, timezone);
  return stats.lastPracticeDate >= addDays(today, -1) ? stats.currentStreak : 0;
};

// Mon–Sun of the week containing `now` (user's timezone), for the week row.
export const currentWeek = (timezone: string | undefined, now = new Date()) => {
  const today = toLocalDate(now, timezone);
  const monday = addDays(today, -weekdayIndex(today));
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    return { date, label: WEEKDAY_LABELS[i], isToday: date === today };
  });
};
