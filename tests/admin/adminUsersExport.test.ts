import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser } from '../helpers/users';
import { createAdmin, loginAdmin, studio } from '../helpers/admins';
import app from '../../src/app';
import { User } from '../../src/app/modules/user/user.model';
import { UserDevice } from '../../src/app/modules/userDevice/userDevice.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { auditLogService } from '../../src/app/modules/auditLog/auditLog.service';
import { adminUsersService } from '../../src/app/modules/adminUsers/adminUsers.service';
import { USER_EXPORT_COLUMNS } from '../../src/app/modules/adminUsers/adminUsers.export';
import { ADMIN_USERS_SORTS } from '../../src/app/modules/adminUsers/adminUsers.constants';
import { CSV_BOM, csvCell, csvRow } from '../../src/app/utils/csv';
import { seedTestUsers } from '../../scripts/seedTestUsers';
import { seedTestBilling } from '../../scripts/seedTestBilling';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const URL = '/users/export.csv'; // studio().call adds /api/v1/admin
const HEADERS = USER_EXPORT_COLUMNS.map((c) => c.header);

// The raw bytes, so the BOM is checked as sent (no decoder in between).
const raw = (req: request.Test) =>
  req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

// Minimal RFC 4180 parser for the checks (quoted cells, "" escapes, CRLF).
const parseCsv = (text: string) => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else cell += ch;
  }
  if (cell || row.length) throw new Error('CSV does not end with CRLF');
  return rows;
};

const download = async (call: Awaited<ReturnType<typeof studio>>['call'], qs = '') => {
  const res = await raw(call('get', `${URL}${qs}`)).expect(200);
  const body = (res.body as Buffer).toString('utf8');
  expect(body.startsWith(CSV_BOM)).toBe(true);
  const [header, ...rows] = parseCsv(body.slice(1));
  expect(header).toEqual(HEADERS);
  return { res, body, rows, col: (name: string) => rows.map((r) => r[HEADERS.indexOf(name)]) };
};

const quiet = async (fn: () => Promise<unknown>) => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  const table = jest.spyOn(console, 'table').mockImplementation(() => undefined);
  try {
    await fn();
  } finally {
    log.mockRestore();
    table.mockRestore();
  }
};

describe('csvCell / csvRow', () => {
  it.each([
    ['=SUM(A1:A2)', "'=SUM(A1:A2)"],
    ['+12', "'+12"],
    ['-1+1', "'-1+1"],
    ['@cmd', "'@cmd"],
    ['\tx', "'\tx"],
    ['\rx', "\"'\rx\""],
    ['=HYPERLINK("http://x","y")', '"\'=HYPERLINK(""http://x"",""y"")"'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    [' padded', '" padded"'],
    ['Lukšė 🧘', 'Lukšė 🧘'],
    ['plain', 'plain'],
  ])('%j → %j', (input, out) => {
    expect(csvCell(input)).toBe(out);
  });

  it('leaves numbers alone and formats empties and dates', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(0)).toBe('0');
    expect(csvCell(NaN)).toBe('');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(new Date('2026-12-06T10:00:00Z'))).toBe('2026-12-06T10:00:00.000Z');
    expect(csvRow(['a', 1, null])).toBe('a,1,\r\n');
  });
});

describe('GET /admin/users/export.csv', () => {
  it('sends a dated UTF-8 CSV with a BOM and only the allow-listed columns', async () => {
    const { call } = await studio();
    const user = await createVerifiedUser('lukse@example.com');
    await User.updateOne({ _id: user._id }, { name: '=HYPERLINK("http://evil","Lukšė 🧘")', appAccountToken: '7a6c1e5e-0000-4000-8000-000000000001' });
    await UserDevice.create({ userId: user._id, platform: 'ios', pushToken: 'PUSH-TOKEN-SECRET', lastSeenAt: new Date() });

    const { res, body, rows } = await download(call);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="romu-users-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers['cache-control']).toBe('no-store');

    expect(rows).toHaveLength(1);
    const row = Object.fromEntries(HEADERS.map((h, i) => [h, rows[0][i]]));
    expect(row).toMatchObject({
      'User ID': String(user._id),
      Name: '\'=HYPERLINK("http://evil","Lukšė 🧘")',
      Email: 'lukse@example.com',
      'Email verified': 'yes',
      'Account status': 'active',
      'Subscription status': 'expired',
      Plan: '',
      Store: '',
    });

    const stored = await User.findById(user._id).select('+password').lean();
    for (const secret of [stored!.password!, 'PUSH-TOKEN-SECRET', '7a6c1e5e-0000-4000-8000-000000000001']) {
      expect(body).not.toContain(secret);
    }
  });

  it('matches the list for every filter and sort (dev TEST data)', async () => {
    const { call } = await studio('owner@romu.test');
    await quiet(async () => {
      await seedTestUsers.seed();
      await seedTestBilling.seed();
    });

    const listEmails = async (q: Record<string, string>) =>
      (await adminUsersService.listUsers({ ...q, limit: 100 } as never)).data.map((u) => u.email);

    const cases: Record<string, string>[] = [
      {},
      { subscriptionStatus: 'subscribed' },
      { subscriptionStatus: 'expired,cancels' },
      { plan: 'yearly' },
      { plan: 'trial' },
      { joined: '30d' },
      { searchTerm: 'test.user1' },
      { subscriptionStatus: 'subscribed', plan: 'monthly', sort: 'email' },
      ...ADMIN_USERS_SORTS.map((sort) => ({ sort })),
    ];
    for (const q of cases) {
      const { col } = await download(call, `?${new URLSearchParams(q)}`);
      expect({ q, emails: col('Email') }).toEqual({ q, emails: await listEmails(q) });
    }

    // Spot numbers from the step 5 tables
    expect((await download(call, '?subscriptionStatus=subscribed')).rows).toHaveLength(8);
    expect((await download(call, '?plan=yearly')).rows).toHaveLength(4);
    const trial = await download(call, '?plan=trial&sort=email');
    expect(trial.col('Plan')).toEqual(['trial', 'trial']);
    expect(trial.col('Trial ends at').every((v) => /^\d{4}-\d{2}-\d{2}T/.test(v))).toBe(true);
  });

  it('streams more than one cursor batch', async () => {
    const { call } = await studio();
    const now = Date.now();
    await User.insertMany(
      Array.from({ length: 1205 }, (_, i) => ({
        name: `Bulk ${i}`,
        email: `bulk${i}@example.com`,
        emailVerifiedAt: new Date(),
        createdAt: new Date(now - i * 1000),
      })),
    );
    const { rows, col } = await download(call);
    expect(rows).toHaveLength(1205);
    expect(new Set(col('Email')).size).toBe(1205);
    expect(col('Email')[0]).toBe('bulk0@example.com'); // newest first
  });

  it('audits every export: admin, filters and row count, no data', async () => {
    const { call, admin } = await studio();
    await createVerifiedUser('a@example.com');
    await createVerifiedUser('b@example.com');

    await download(call, '?searchTerm=example&plan=monthly');
    await download(call, '?sort=email');

    const logs = await AuditLog.find({ entityType: 'export' }).sort({ createdAt: 1 }).lean();
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      adminId: admin._id,
      action: 'users_exported',
      entityName: 'Users',
      changes: { filters: { searchTerm: 'example', plan: 'monthly' }, rowCount: 0, completed: true },
    });
    expect(logs[1].changes).toEqual({ filters: { sort: 'email' }, rowCount: 2, completed: true });
    expect(JSON.stringify(logs)).not.toContain('@example.com');

    const feed = await call('get', '/audit-logs?entityType=export').expect(200);
    expect(feed.body.data.map((i: { text: string }) => i.text)).toEqual([
      'Amanda exported 2 users',
      'Amanda exported 0 users',
    ]);
    expect(feed.body.data[0].entity).toMatchObject({ type: 'export', name: 'Users export', deleted: false });
    expect(feed.body.data[0]).not.toHaveProperty('changes');
  });

  it('sends nothing when the audit entry cannot be written (fail closed)', async () => {
    const { call } = await studio();
    await createVerifiedUser('a@example.com');
    const spy = jest.spyOn(auditLogService, 'record').mockRejectedValueOnce(new Error('audit down'));
    try {
      const res = await call('get', URL).expect(500);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.body.success).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain('a@example.com');
    } finally {
      spy.mockRestore();
    }
  });

  it('is owner only: editors get 403, nothing audited; no token is 401', async () => {
    await createAdmin('editor@romu.test', { role: 'editor', name: 'Ed' });
    const { accessToken } = await loginAdmin('editor@romu.test');
    await createVerifiedUser('a@example.com');

    const res = await request(app).get(`/api/v1/admin${URL}`).set('Authorization', `Bearer ${accessToken}`).expect(403);
    expect(JSON.stringify(res.body)).not.toContain('a@example.com');
    await request(app).get(`/api/v1/admin${URL}`).expect(401);
    expect(await AuditLog.countDocuments({ entityType: 'export' })).toBe(0);
  });

  it.each([
    ['?page=2'],
    ['?limit=10'],
    ['?fields=password'],
    ['?plan=weekly'],
    ['?subscriptionStatus=subscribed,subscribed'],
    ['?email[$ne]=x'],
  ])('rejects %s with 400 and audits nothing', async (qs) => {
    const { call } = await studio();
    await call('get', `${URL}${qs}`).expect(400);
    expect(await AuditLog.countDocuments({ entityType: 'export' })).toBe(0);
  });
});
