import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser } from '../helpers/users';
import { createAdmin, loginAdmin, studio } from '../helpers/admins';
import { parseCsv, raw } from '../helpers/csv';
import app from '../../src/app';
import { Payment } from '../../src/app/modules/payment/payment.model';
import { User } from '../../src/app/modules/user/user.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { auditLogService } from '../../src/app/modules/auditLog/auditLog.service';
import { userService } from '../../src/app/modules/user/user.service';
import { splitStoreFee } from '../../src/app/modules/billing/money';
import { adminPaymentsService } from '../../src/app/modules/adminPayments/adminPayments.service';
import { PAYMENT_EXPORT_COLUMNS, toMajor } from '../../src/app/modules/adminPayments/adminPayments.export';
import { CSV_BOM } from '../../src/app/utils/csv';
import { seedTestUsers } from '../../scripts/seedTestUsers';
import { seedTestBilling } from '../../scripts/seedTestBilling';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const HEADERS = PAYMENT_EXPORT_COLUMNS.map((c) => c.header);

let seq = 0;
const pay = (
  occurredAt: string,
  grossCents: number,
  {
    type = 'renewal',
    currency = 'EUR',
    environment = 'production',
    store = 'apple',
    email = 'buyer@example.com' as string | null,
    userId = null as Types.ObjectId | null,
    country = 'LT',
  } = {},
) =>
  Payment.create({
    subscriptionId: new Types.ObjectId(),
    userId,
    ...(email ? { customerEmail: email } : {}),
    store,
    storeTransactionId: `SECRET-TX-${++seq}`,
    type,
    plan: 'monthly',
    ...splitStoreFee(type === 'refund' ? -Math.abs(grossCents) : grossCents),
    currency,
    country,
    occurredAt: new Date(occurredAt),
    environment,
  });

const list = (query: Record<string, string | number> = {}) => adminPaymentsService.listPayments(query);
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('adminPaymentsService.listPayments (M4)', () => {
  it('lists production payments newest first, allow-listed, in their own currency (D2, D3)', async () => {
    const user = await createVerifiedUser('ieva@example.com');
    const a = await pay('2026-11-03T10:00:00Z', 999, { type: 'new', userId: user._id, email: 'ieva@example.com' });
    const b = await pay('2026-11-20T10:00:00Z', 999, { type: 'refund', userId: user._id, email: 'ieva@example.com' });
    const c = await pay('2026-11-10T10:00:00Z', 24999, { currency: 'PLN', store: 'google' });
    await pay('2026-11-11T10:00:00Z', 999, { environment: 'sandbox' });

    const { data, meta } = await list();
    expect(ids(data)).toEqual([String(b._id), String(c._id), String(a._id)]);
    expect(meta).toEqual({ page: 1, limit: 20, total: 3, totalPage: 1 });
    expect(data[0]).toEqual({
      id: String(b._id),
      occurredAt: new Date('2026-11-20T10:00:00Z'),
      type: 'refund',
      plan: 'monthly',
      store: 'apple',
      currency: 'EUR',
      country: 'LT',
      grossCents: -999,
      storeFeeCents: -150,
      netCents: -849,
      customer: { userId: String(user._id), email: 'ieva@example.com', name: 'Natasha', deleted: false },
    });
    expect(data[1]).toMatchObject({ currency: 'PLN', grossCents: 24999, storeFeeCents: 3750, netCents: 21249 });
    const json = JSON.stringify(data);
    expect(json).not.toContain('SECRET-TX');
    expect(json).not.toContain('subscriptionId');
  });

  it('filters by store, type, month (UTC edges) and search, alone and combined', async () => {
    const oct = await pay('2026-10-31T23:59:59.999Z', 100, { email: 'early@example.com' });
    const n1 = await pay('2026-11-01T00:00:00.000Z', 200, { store: 'google', type: 'new', email: 'Ieva.K@Example.com' });
    const n2 = await pay('2026-11-30T23:59:59.999Z', 300, { type: 'refund', email: 'greta@example.com' });
    const dec = await pay('2026-12-01T00:00:00.000Z', 400, { store: 'google', email: 'ieva.k@example.com' });

    expect(ids((await list({ month: '2026-11' })).data)).toEqual([String(n2._id), String(n1._id)]);
    expect(ids((await list({ store: 'google' })).data)).toEqual([String(dec._id), String(n1._id)]);
    expect(ids((await list({ type: 'refund' })).data)).toEqual([String(n2._id)]);
    expect(ids((await list({ searchTerm: 'IEVA.K' })).data)).toEqual([String(dec._id), String(n1._id)]);
    expect(ids((await list({ searchTerm: 'ieva', month: '2026-11', store: 'google', type: 'new' })).data)).toEqual([
      String(n1._id),
    ]);
    expect(ids((await list({ month: '2026-10' })).data)).toEqual([String(oct._id)]);
    // Regex characters are literal.
    expect((await list({ searchTerm: '.*' })).data).toEqual([]);
    expect(ids((await list({ searchTerm: 'k@example.' })).data)).toHaveLength(2);
  });

  it('keeps a deleted account\'s payments with their email and a "deleted" marker', async () => {
    const user = await createVerifiedUser('gone@example.com');
    await pay('2026-11-05T10:00:00Z', 999, { userId: user._id, email: 'gone@example.com' });
    await pay('2026-11-06T10:00:00Z', 999, { email: null }); // no user ever known
    await userService.deleteAccount(String(user._id));

    const { data } = await list({ searchTerm: 'gone@' });
    expect(data).toHaveLength(1);
    expect(data[0].customer).toEqual({ userId: null, email: 'gone@example.com', name: null, deleted: true });
    expect(await User.countDocuments()).toBe(0);

    const all = await list();
    expect(all.data.find((r) => r.customer.email === null)?.customer).toEqual({
      userId: null,
      email: null,
      name: null,
      deleted: true,
    });
  });

  it('pages with meta', async () => {
    for (let i = 0; i < 25; i += 1) await pay(new Date(Date.UTC(2026, 10, 1, i)).toISOString(), 999);
    const p2 = await list({ page: 2, limit: 10 });
    expect(p2.meta).toEqual({ page: 2, limit: 10, total: 25, totalPage: 3 });
    expect(p2.data).toHaveLength(10);
    expect((await list({ page: 3, limit: 10 })).data).toHaveLength(5);
  });

  it('uses the { environment, occurredAt } index', async () => {
    await pay('2026-11-05T10:00:00Z', 999);
    const plan = await Payment.find({ environment: 'production', occurredAt: { $gte: new Date('2026-11-01') } })
      .sort({ occurredAt: -1, _id: -1 })
      .explain('queryPlanner');
    expect(JSON.stringify(plan)).toContain('environment_1_occurredAt_1');
  });
});

describe('GET /admin/payments', () => {
  it('returns the list with meta to the owner', async () => {
    const { call } = await studio();
    await pay('2026-11-05T10:00:00Z', 999);
    const res = await call('get', '/payments?month=2026-11&limit=5').expect(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 5, total: 1, totalPage: 1 });
    expect(res.body.data[0]).toMatchObject({ grossCents: 999, customer: { email: 'buyer@example.com', deleted: true } });
  });

  it('rejects unknown, repeated or malformed params (400)', async () => {
    const { call } = await studio();
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
    const bad = [
      'sort=amount',
      'fields=storeTransactionId',
      'store=apple&store=google',
      'store=amazon',
      'type=foo',
      'type=new&type=refund',
      'month=2026-13',
      'month=2019-12',
      `month=${next}`,
      'month=2026-11&month=2026-10',
      'limit=101',
      'limit=0',
      'page=0',
      'searchTerm[$ne]=x',
      `searchTerm=${'a'.repeat(101)}`,
    ];
    for (const q of bad) {
      const res = await call('get', `/payments?${q}`);
      expect([q, res.status]).toEqual([q, 400]);
    }
  });

  it('is owner only: editors get 403, no token 401', async () => {
    await createAdmin('editor@romu.test', { role: 'editor', name: 'Ed' });
    const { accessToken } = await loginAdmin('editor@romu.test');
    await pay('2026-11-05T10:00:00Z', 999);
    for (const url of ['/api/v1/admin/payments', '/api/v1/admin/payments/export.csv']) {
      const res = await request(app).get(url).set('Authorization', `Bearer ${accessToken}`).expect(403);
      expect(JSON.stringify(res.body)).not.toContain('buyer@example.com');
      await request(app).get(url).expect(401);
    }
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});

describe('GET /admin/payments/export.csv (M6b)', () => {
  const download = async (call: Awaited<ReturnType<typeof studio>>['call'], qs = '') => {
    const res = await raw(call('get', `/payments/export.csv${qs}`)).expect(200);
    const body = (res.body as Buffer).toString('utf8');
    expect(body.startsWith(CSV_BOM)).toBe(true);
    const [header, ...rows] = parseCsv(body.slice(1));
    expect(header).toEqual(HEADERS);
    return { res, body, rows, col: (name: string) => rows.map((r) => r[HEADERS.indexOf(name)]) };
  };

  it('streams the list rows as CSV with decimal amounts, escaping and no secrets', async () => {
    const { call } = await studio();
    const user = await createVerifiedUser('ieva@example.com');
    await pay('2026-11-03T10:00:00Z', 999, { type: 'new', userId: user._id, email: 'ieva@example.com' });
    await pay('2026-11-20T10:00:00Z', 999, { type: 'refund', userId: user._id, email: 'ieva@example.com' });
    await pay('2026-11-10T10:00:00Z', 24999, { currency: 'PLN', store: 'google', email: '=cmd@example.com' });
    await pay('2026-11-12T10:00:00Z', 1200, { currency: 'JPY' });
    await pay('2026-11-11T10:00:00Z', 999, { environment: 'sandbox' });

    const { res, body, rows, col } = await download(call, '?month=2026-11');
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="romu-payments-2026-11.csv"');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(rows).toHaveLength(4);
    expect(col('Type')).toEqual(['refund', 'renewal', 'renewal', 'new']);
    expect(col('Currency')).toEqual(['EUR', 'JPY', 'PLN', 'EUR']);
    expect(col('Gross')).toEqual(['-9.99', '1200', '249.99', '9.99']);
    expect(col('Est. store fee')).toEqual(['-1.5', '180', '37.5', '1.5']);
    expect(col('Est. net')).toEqual(['-8.49', '1020', '212.49', '8.49']);
    expect(col('Customer email')).toEqual(['ieva@example.com', 'buyer@example.com', "'=cmd@example.com", 'ieva@example.com']);
    expect(col('Customer name')).toEqual(['Natasha', '', '', 'Natasha']);
    expect(col('Deleted user')).toEqual(['no', 'yes', 'yes', 'no']);
    expect(col('Date (UTC)')[0]).toBe('2026-11-20T10:00:00.000Z');
    expect(body).not.toContain('SECRET-TX');

    // Same rows and order as the list, for each filter.
    for (const qs of ['', 'store=google', 'type=new', 'searchTerm=ieva', 'month=2026-11&type=refund']) {
      const query = Object.fromEntries(new URLSearchParams(qs));
      const listed = (await list({ ...query, limit: 100 })).data.map((r) => r.id);
      const { col: c } = await download(call, qs ? `?${qs}` : '');
      expect([qs, c('Payment ID')]).toEqual([qs, listed]);
    }
  });

  it('dates the file name when there is no month', async () => {
    const { call } = await studio();
    const { res } = await download(call);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="romu-payments-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
  });

  it('audits every export with its filters, never the search term (D4)', async () => {
    const { call, admin } = await studio();
    await pay('2026-11-03T10:00:00Z', 999, { email: 'ieva@example.com' });
    await pay('2026-11-04T10:00:00Z', 999, { email: 'greta@example.com' });

    await download(call, '?searchTerm=ieva%40example&month=2026-11&store=apple&type=renewal');
    await download(call);

    const logs = await AuditLog.find({ entityType: 'export' }).sort({ createdAt: 1 }).lean();
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ adminId: admin._id, action: 'payments_exported', entityName: 'Payments' });
    expect(logs[0].changes).toEqual({
      filters: { month: '2026-11', store: 'apple', type: 'renewal', search: true },
      rowCount: 1,
      completed: true,
    });
    // No filters: Mongoose drops the empty `filters` object on save.
    expect(logs[1].changes).toEqual({ rowCount: 2, completed: true });
    expect(JSON.stringify(logs)).not.toContain('example');

    const feed = await call('get', '/audit-logs?entityType=export').expect(200);
    expect(feed.body.data.map((i: { text: string; entity: { name: string } }) => [i.text, i.entity.name])).toEqual([
      ['Amanda exported 2 payments', 'Payments export'],
      ['Amanda exported 1 payment', 'Payments export'],
    ]);
  });

  it('sends nothing when the audit entry cannot be written (fail closed)', async () => {
    const { call } = await studio();
    await pay('2026-11-03T10:00:00Z', 999);
    const spy = jest.spyOn(auditLogService, 'record').mockRejectedValueOnce(new Error('audit down'));
    try {
      const res = await call('get', '/payments/export.csv').expect(500);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(JSON.stringify(res.body)).not.toContain('buyer@example.com');
    } finally {
      spy.mockRestore();
    }
  });

  it('rejects page/limit and the list\'s bad params (400), nothing audited', async () => {
    const { call } = await studio();
    for (const q of ['page=1', 'limit=10', 'store=apple&store=google', 'month=2026-13', 'foo=bar']) {
      const res = await call('get', `/payments/export.csv?${q}`);
      expect([q, res.status]).toEqual([q, 400]);
    }
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  it('formats amounts in the currency\'s own digits', () => {
    expect(toMajor(-999, 'EUR')).toBe(-9.99);
    expect(toMajor(1200, 'JPY')).toBe(1200);
    expect(toMajor(899, 'GBP')).toBe(8.99);
  });
});

describe('dev TEST data (step 4 seed, run on 2026-12-06)', () => {
  it('gives the browser check rows per month', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const consoleTable = jest.spyOn(console, 'table').mockImplementation(() => undefined);
    try {
      await createAdmin('owner@romu.test');
      await seedTestUsers.seed();
      await seedTestBilling.seed(new Date('2026-12-06T10:00:00.000Z'));
    } finally {
      log.mockRestore();
      consoleTable.mockRestore();
    }

    const count = async (q: Record<string, string>) => (await list({ ...q, limit: 100 })).meta.total;
    const summary: Record<string, unknown> = {};
    for (const month of ['2026-09', '2026-10', '2026-11', '2026-12']) {
      const { data } = await list({ month, limit: 100 });
      summary[month] = {
        rows: data.length,
        new: data.filter((r) => r.type === 'new').length,
        renewal: data.filter((r) => r.type === 'renewal').length,
        refund: data.filter((r) => r.type === 'refund').length,
        apple: await count({ month, store: 'apple' }),
        google: await count({ month, store: 'google' }),
        other: data.filter((r) => r.currency !== 'EUR').map((r) => `${r.currency} ${r.grossCents} ${r.type}`),
      };
    }
    // 24 production rows (26 − 2 sandbox); every currency counted as a row.
    expect((await list({ limit: 100 })).meta.total).toBe(24);
    expect(summary).toEqual({
      '2026-09': { rows: 2, new: 2, renewal: 0, refund: 0, apple: 2, google: 0, other: [] },
      '2026-10': { rows: 8, new: 6, renewal: 2, refund: 0, apple: 6, google: 2, other: ['GBP 899 new'] },
      '2026-11': {
        rows: 10,
        new: 3,
        renewal: 6,
        refund: 1,
        apple: 6,
        google: 4,
        other: ['PLN 24999 new', 'GBP 899 renewal'],
      },
      '2026-12': { rows: 4, new: 1, renewal: 3, refund: 0, apple: 2, google: 2, other: ['GBP 899 renewal'] },
    });
    expect(await count({ searchTerm: 'test.user14' })).toBe(0); // sandbox only
    expect(await count({ searchTerm: 'TEST.USER13' })).toBe(2);
  });
});
