import {
  addDays,
  computeStreaks,
  currentWeek,
  effectiveCurrentStreak,
  toLocalDate,
  weekdayIndex,
} from '../../src/app/modules/practiceSession/streak';

describe('toLocalDate', () => {
  it('uses the user’s timezone around midnight', () => {
    // 22:30 UTC on 24 Nov is 00:30 on 25 Nov in Vilnius (UTC+2 in winter)
    const instant = new Date('2026-11-24T22:30:00Z');
    expect(toLocalDate(instant, 'UTC')).toBe('2026-11-24');
    expect(toLocalDate(instant, 'Europe/Vilnius')).toBe('2026-11-25');
    expect(toLocalDate(instant, 'America/New_York')).toBe('2026-11-24');
  });

  it('falls back to UTC for an invalid timezone', () => {
    expect(toLocalDate(new Date('2026-11-24T22:30:00Z'), 'Not/AZone')).toBe('2026-11-24');
  });
});

describe('day arithmetic', () => {
  it('crosses month, year and DST boundaries', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30'); // EU DST change day
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('weekdayIndex is Monday-based', () => {
    expect(weekdayIndex('2026-11-23')).toBe(0); // Monday
    expect(weekdayIndex('2026-11-29')).toBe(6); // Sunday
  });
});

describe('computeStreaks', () => {
  it('counts consecutive days ending at the latest day', () => {
    expect(computeStreaks(['2026-11-20', '2026-11-21', '2026-11-22'])).toEqual({
      latest: '2026-11-22',
      current: 3,
      longest: 3,
    });
  });

  it('resets after a gap but remembers the longest run', () => {
    expect(computeStreaks(['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-05'])).toEqual({
      latest: '2026-11-05',
      current: 1,
      longest: 3,
    });
  });

  it('ignores order and duplicates (two sessions the same day count once)', () => {
    expect(computeStreaks(['2026-11-22', '2026-11-20', '2026-11-21', '2026-11-21'])).toMatchObject({
      current: 3,
    });
  });

  it('is empty without dates', () => {
    expect(computeStreaks([])).toEqual({ latest: null, current: 0, longest: 0 });
  });
});

describe('effectiveCurrentStreak (read rule)', () => {
  const now = new Date('2026-11-25T10:00:00Z');
  const stats = (lastPracticeDate: string | null) => ({ currentStreak: 5, lastPracticeDate });

  it('keeps the streak when the last day is today or yesterday', () => {
    expect(effectiveCurrentStreak(stats('2026-11-25'), 'UTC', now)).toBe(5);
    expect(effectiveCurrentStreak(stats('2026-11-24'), 'UTC', now)).toBe(5);
  });

  it('returns 0 once a day was missed', () => {
    expect(effectiveCurrentStreak(stats('2026-11-23'), 'UTC', now)).toBe(0);
    expect(effectiveCurrentStreak(stats(null), 'UTC', now)).toBe(0);
  });

  it('judges "yesterday" in the user’s timezone', () => {
    // 23:30 UTC on 25 Nov is already 26 Nov in Vilnius: 24 Nov is two days ago there.
    const lateUtc = new Date('2026-11-25T23:30:00Z');
    expect(effectiveCurrentStreak(stats('2026-11-24'), 'UTC', lateUtc)).toBe(5);
    expect(effectiveCurrentStreak(stats('2026-11-24'), 'Europe/Vilnius', lateUtc)).toBe(0);
  });
});

describe('currentWeek', () => {
  it('returns Mon–Sun of the local week with today flagged', () => {
    const week = currentWeek('UTC', new Date('2026-11-25T10:00:00Z')); // a Wednesday
    expect(week.map((d) => d.date)).toEqual([
      '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29',
    ]);
    expect(week.map((d) => d.label).join('')).toBe('MTWTFSS');
    expect(week.filter((d) => d.isToday).map((d) => d.date)).toEqual(['2026-11-25']);
  });

  it('starts a new week on Monday in the user’s timezone', () => {
    // Sunday 23:30 UTC is already Monday in Vilnius
    const instant = new Date('2026-11-29T23:30:00Z');
    expect(currentWeek('UTC', instant)[0].date).toBe('2026-11-23');
    expect(currentWeek('Europe/Vilnius', instant)[0].date).toBe('2026-11-30');
  });
});
