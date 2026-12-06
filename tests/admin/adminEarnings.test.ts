import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createAdmin, loginAdmin, studio } from '../helpers/admins';
import request from 'supertest';
import app from '../../src/app';
import { Payment } from '../../src/app/modules/payment/payment.model';
import { splitStoreFee } from '../../src/app/modules/billing/money';
import { adminEarningsService } from '../../src/app/modules/adminEarnings/adminEarnings.service';
import { earningsWindows } from '../../src/app/modules/adminEarnings/earnings.windows';
import { adminOverviewService } from '../../src/app/modules/adminOverview/adminOverview.service';
import { seedTestUsers } from '../../scripts/seedTestUsers';
import { seedTestBilling } from '../../scripts/seedTestBilling';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const NOW = new Date('2026-12-06T15:30:00.000Z');

let seq = 0;
const pay = (
  occurredAt: string,
  grossCents: number,
  {
    type = 'renewal',
    currency = 'EUR',
    environment = 'production',
    plan = 'monthly',
  }: { type?: string; currency?: string; environment?: string; plan?: string } = {},
) =>
  Payment.create({
    subscriptionId: new Types.ObjectId(),
    store: seq % 2 ? 'apple' : 'google',
    storeTransactionId: `T-${++seq}`,
    type,
    plan,
    ...splitStoreFee(type === 'refund' ? -Math.abs(grossCents) : grossCents),
    currency,
    occurredAt: new Date(occurredAt),
    environment,
  });

const empty = {
  grossCents: 0,
  storeFeeCents: 0,
  netCents: 0,
  payments: 0,
  new: { count: 0, grossCents: 0 },
  renewals: { count: 0, grossCents: 0 },
  refunds: { count: 0, grossCents: 0 },
};

describe('earningsWindows (UTC)', () => {
  it('compares a past month with the whole previous month', () => {
    const w = earningsWindows('2026-11', NOW);
    expect(w.isCurrentMonth).toBe(false);
    expect(w.selected).toEqual({
      month: '2026-11',
      from: new Date('2026-11-01T00:00:00Z'),
      to: new Date('2026-12-01T00:00:00Z'),
      partial: false,
    });
    expect(w.previous).toEqual({
      month: '2026-10',
      from: new Date('2026-10-01T00:00:00Z'),
      to: new Date('2026-11-01T00:00:00Z'),
      partial: false,
    });
  });

  it('January compares with the previous December', () => {
    expect(earningsWindows('2026-01', NOW).previous.month).toBe('2025-12');
  });

  it('compares the current month to date with the same elapsed time of the previous month', () => {
    const w = earningsWindows('2026-12', NOW);
    expect(w.isCurrentMonth).toBe(true);
    expect(w.selected.to).toEqual(new Date('2026-12-06T15:30:00.001Z'));
    expect(w.selected.partial).toBe(true);
    expect(w.previous).toEqual({
      month: '2026-11',
      from: new Date('2026-11-01T00:00:00Z'),
      to: new Date('2026-11-06T15:30:00.001Z'),
      partial: true,
    });
  });

  it('caps the comparison at the end of a shorter previous month (Mar 31 → all of February)', () => {
    const w = earningsWindows('2026-03', new Date('2026-03-31T12:00:00Z'));
    expect(w.previous.to).toEqual(new Date('2026-03-01T00:00:00Z'));
    expect(w.previous.partial).toBe(false);
  });
});

describe('adminEarningsService.getSummary', () => {
  it('returns zeros, no other currencies and no first month without payments', async () => {
    const s = await adminEarningsService.getSummary({ month: '2026-11' }, NOW);
    expect(s).toMatchObject({ month: '2026-11', isCurrentMonth: false, feeRate: 0.15, otherCurrencies: [], firstMonth: null });
    expect(s.eur.current).toEqual(empty);
    expect(s.eur.previous).toEqual(empty);
    expect(s.eur.change).toEqual({ netPct: null, grossPct: null, paymentsDiff: 0 });
    expect(s.range).toEqual({
      month: '2026-11',
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-12-01T00:00:00.000Z',
      partial: false,
    });
  });

  it('splits new / renewals, keeps refunds negative and adds up gross, fees and net', async () => {
    await pay('2026-11-03T10:00:00Z', 999, { type: 'new' });
    await pay('2026-11-10T10:00:00Z', 5999, { type: 'new', plan: 'yearly' });
    await pay('2026-11-12T10:00:00Z', 999);
    await pay('2026-11-20T10:00:00Z', 999, { type: 'refund' });
    await pay('2026-10-15T10:00:00Z', 999);

    const { eur } = await adminEarningsService.getSummary({ month: '2026-11' }, NOW);
    expect(eur.current).toEqual({
      grossCents: 999 + 5999 + 999 - 999,
      storeFeeCents: 150 + 900 + 150 - 150,
      netCents: 849 + 5099 + 849 - 849,
      payments: 3,
      new: { count: 2, grossCents: 6998 },
      renewals: { count: 1, grossCents: 999 },
      refunds: { count: 1, grossCents: -999 },
    });
    expect(eur.current.grossCents - eur.current.storeFeeCents).toBe(eur.current.netCents);
    expect(eur.previous).toMatchObject({ grossCents: 999, netCents: 849, payments: 1 });
    expect(eur.change).toEqual({
      netPct: Math.round(((5948 - 849) / 849) * 1000) / 10,
      grossPct: Math.round(((6998 - 999) / 999) * 1000) / 10,
      paymentsDiff: 2,
    });
  });

  it('never counts sandbox payments (D2)', async () => {
    await pay('2026-11-03T10:00:00Z', 999, { environment: 'sandbox' });
    await pay('2026-11-04T10:00:00Z', 999, { environment: 'sandbox', currency: 'GBP' });
    await pay('2026-11-05T10:00:00Z', 999);

    const s = await adminEarningsService.getSummary({ month: '2026-11' }, NOW);
    expect(s.eur.current).toMatchObject({ grossCents: 999, payments: 1 });
    expect(s.otherCurrencies).toEqual([]);
    expect(s.firstMonth).toBe('2026-11');
  });

  it('keeps other currencies out of the € totals, each with its own totals (D3)', async () => {
    await pay('2026-11-05T10:00:00Z', 999);
    await pay('2026-11-06T10:00:00Z', 899, { currency: 'GBP' });
    await pay('2026-10-06T10:00:00Z', 899, { currency: 'GBP' });
    await pay('2026-11-07T10:00:00Z', 24999, { currency: 'PLN', type: 'new', plan: 'yearly' });
    await pay('2026-10-07T10:00:00Z', 1200, { currency: 'JPY' }); // previous month only

    const s = await adminEarningsService.getSummary({ month: '2026-11' }, NOW);
    expect(s.eur.current).toMatchObject({ grossCents: 999, payments: 1 });
    expect(s.otherCurrencies.map((c) => c.currency)).toEqual(['GBP', 'JPY', 'PLN']);
    const [gbp, jpy, pln] = s.otherCurrencies;
    expect(gbp.current).toMatchObject({ grossCents: 899, storeFeeCents: 135, netCents: 764, payments: 1 });
    expect(gbp.previous).toMatchObject({ grossCents: 899, payments: 1 });
    expect(jpy.current).toEqual(empty);
    expect(jpy.previous).toMatchObject({ grossCents: 1200, payments: 1 });
    expect(pln.current).toMatchObject({ grossCents: 24999, storeFeeCents: 3750, netCents: 21249, new: { count: 1, grossCents: 24999 } });
  });

  it('splits months on UTC edges', async () => {
    await pay('2026-10-31T23:59:59.999Z', 100);
    await pay('2026-11-01T00:00:00.000Z', 200);
    await pay('2026-11-30T23:59:59.999Z', 300);
    await pay('2026-12-01T00:00:00.000Z', 400);

    const { eur } = await adminEarningsService.getSummary({ month: '2026-11' }, NOW);
    expect(eur.current.grossCents).toBe(500);
    expect(eur.previous.grossCents).toBe(100);
  });

  it('compares the current month with the same elapsed days of the previous one', async () => {
    await pay('2026-11-02T10:00:00Z', 999); // in Nov 1–6
    await pay('2026-11-06T15:30:00Z', 999); // the same instant as now, a month earlier: in
    await pay('2026-11-06T15:30:01Z', 999); // just after: out
    await pay('2026-11-20T10:00:00Z', 999); // out
    await pay('2026-12-02T10:00:00Z', 5999, { type: 'new', plan: 'yearly' });
    await pay('2026-12-06T15:30:00Z', 999); // exactly now: in
    await pay('2026-12-06T16:00:00Z', 999); // after now: not yet

    const s = await adminEarningsService.getSummary({}, NOW);
    expect(s).toMatchObject({ month: '2026-12', isCurrentMonth: true, previous: { month: '2026-11', partial: true } });
    expect(s.eur.current).toMatchObject({ grossCents: 6998, payments: 2 });
    expect(s.eur.previous).toMatchObject({ grossCents: 1998, payments: 2 });
    expect(s.eur.change.paymentsDiff).toBe(0);
  });

  it('gives null percentages when the previous month is 0', async () => {
    await pay('2026-09-10T10:00:00Z', 999);
    const { eur, firstMonth } = await adminEarningsService.getSummary({ month: '2026-09' }, NOW);
    expect(eur.change).toEqual({ netPct: null, grossPct: null, paymentsDiff: 1 });
    expect(firstMonth).toBe('2026-09');
  });
});

describe('Overview earnings block (M1)', () => {
  it('is null for editors and has the month, chip and 12 months for the owner', async () => {
    await pay('2026-01-15T10:00:00Z', 999);
    await pay('2025-12-15T10:00:00Z', 999); // 13 months ago: outside the sparkline
    await pay('2026-11-02T10:00:00Z', 999);
    await pay('2026-11-20T10:00:00Z', 999);
    await pay('2026-12-02T10:00:00Z', 5999, { type: 'new', plan: 'yearly' });
    await pay('2026-12-03T10:00:00Z', 899, { currency: 'GBP' });
    await pay('2026-12-04T10:00:00Z', 999, { environment: 'sandbox' });

    expect((await adminOverviewService.getOverview(NOW, 'editor')).earnings).toBeNull();
    expect((await adminOverviewService.getOverview(NOW)).earnings).toBeNull();

    const { earnings } = await adminOverviewService.getOverview(NOW, 'owner');
    expect(earnings).toMatchObject({
      month: '2026-12',
      partial: true,
      previous: { month: '2026-11', to: '2026-11-06T15:30:00.001Z', partial: true },
      netCents: 5099,
      previousNetCents: 849,
      changePct: Math.round(((5099 - 849) / 849) * 1000) / 10,
      otherCurrencyCount: 1,
    });
    expect(earnings!.monthly).toHaveLength(12);
    expect(earnings!.monthly[0]).toEqual({ month: '2026-01', netCents: 849 });
    expect(earnings!.monthly[10]).toEqual({ month: '2026-11', netCents: 1698 });
    expect(earnings!.monthly[11]).toEqual({ month: '2026-12', netCents: 5099 });
  });
});

describe('GET /admin/earnings/summary', () => {
  it('returns the summary to the owner', async () => {
    const { call } = await studio();
    await pay(new Date(Date.now() - 60_000).toISOString(), 999, { type: 'new' });

    const res = await call('get', '/earnings/summary').expect(200);
    expect(res.body.data).toMatchObject({ isCurrentMonth: true, eur: { current: { grossCents: 999, payments: 1 } } });
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['eur', 'feeRate', 'firstMonth', 'isCurrentMonth', 'month', 'otherCurrencies', 'previous', 'range'].sort(),
    );
  });

  it('rejects malformed, old or future months and unknown params (400)', async () => {
    const { call } = await studio();
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
    for (const q of ['month=2026-13', 'month=2026-1', 'month=2026-11-01', 'month=2019-12', `month=${next}`, 'from=2026-11-01', 'month[$gt]=2026']) {
      const res = await call('get', `/earnings/summary?${q}`);
      expect([q, res.status]).toEqual([q, 400]);
    }
  });

  it('is owner only: editors get 403, no token 401', async () => {
    await createAdmin('editor@romu.test', { role: 'editor', name: 'Ed' });
    const { accessToken } = await loginAdmin('editor@romu.test');
    await request(app).get('/api/v1/admin/earnings/summary').set('Authorization', `Bearer ${accessToken}`).expect(403);
    await request(app).get('/api/v1/admin/earnings/summary').expect(401);

    // The overview still works for the editor, without earnings.
    const res = await request(app).get('/api/v1/admin/overview').set('Authorization', `Bearer ${accessToken}`).expect(200);
    expect(res.body.data.earnings).toBeNull();
  });
});

describe('dev TEST data (step 4 seed, run on 2026-12-06)', () => {
  const SEED_DAY = new Date('2026-12-06T10:00:00.000Z');

  it('gives the browser check numbers', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const consoleTable = jest.spyOn(console, 'table').mockImplementation(() => undefined);
    try {
      await createAdmin('owner@romu.test');
      await seedTestUsers.seed();
      await seedTestBilling.seed(SEED_DAY);
    } finally {
      log.mockRestore();
      consoleTable.mockRestore();
    }
    const at = new Date(SEED_DAY.getTime() + 60_000);

    const months = await Promise.all(
      ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((month) => adminEarningsService.getSummary({ month }, at)),
    );
    const table = months.map(({ month, eur, otherCurrencies }) => ({
      month,
      payments: eur.current.payments,
      new: eur.current.new.count,
      renewals: eur.current.renewals.count,
      gross: eur.current.grossCents,
      fees: eur.current.storeFeeCents,
      net: eur.current.netCents,
      refunds: eur.current.refunds,
      netPct: eur.change.netPct,
      previousNet: eur.previous.netCents,
      other: otherCurrencies
        .filter((c) => c.current.payments > 0)
        .map((c) => `${c.currency} ${c.current.grossCents}/${c.current.storeFeeCents}/${c.current.netCents}`),
    }));
    const [aug, sep, oct, nov, dec] = table;
    expect(aug).toMatchObject({ payments: 0, net: 0, other: [] });
    expect(sep).toMatchObject({ payments: 2, new: 2, renewals: 0, gross: 1998, fees: 300, net: 1698, netPct: null, other: [] });
    expect(oct).toMatchObject({
      payments: 7,
      new: 5,
      renewals: 2,
      gross: 11993,
      fees: 1800,
      net: 10193,
      netPct: 500.3,
      other: ['GBP 899/135/764'],
    });
    expect(nov).toMatchObject({
      payments: 7,
      new: 2,
      renewals: 5,
      gross: 10994,
      fees: 1650,
      net: 9344,
      refunds: { count: 1, grossCents: -999 },
      netPct: -8.3,
      other: ['GBP 899/135/764', 'PLN 24999/3750/21249'],
    });
    // December to date vs Nov 1–6 (3 monthly renewals, €25.47 net).
    expect(dec).toMatchObject({
      payments: 3,
      new: 1,
      renewals: 2,
      gross: 7997,
      fees: 1200,
      net: 6797,
      previousNet: 2547,
      netPct: 166.9,
      other: ['GBP 899/135/764'],
    });
    expect(table.reduce((n, m) => n + m.new, 0)).toBe(10);
    expect(table.reduce((n, m) => n + m.renewals, 0)).toBe(9);
    expect(months[4].firstMonth).toBe('2026-09');

    const { earnings } = await adminOverviewService.getOverview(at, 'owner');
    expect(earnings).toMatchObject({ month: '2026-12', netCents: 6797, otherCurrencyCount: 1 });
    expect(earnings!.monthly.slice(-4).map((m) => m.netCents)).toEqual([1698, 10193, 9344, 6797]);
    expect(earnings!.changePct).toBe(dec.netPct);
  });
});
