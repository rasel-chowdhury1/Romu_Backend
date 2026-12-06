import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { studio } from '../helpers/admins';
import app from '../../src/app';
import { User } from '../../src/app/modules/user/user.model';
import {
  adminOverviewService,
  changePercent,
} from '../../src/app/modules/adminOverview/adminOverview.service';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const DAY = 86_400_000;
// "Now" for the service tests: 2026-12-06 15:30 UTC.
const NOW = new Date('2026-12-06T15:30:00.000Z');
const TODAY = Date.parse('2026-12-06T00:00:00.000Z');
const WINDOW_START = TODAY - 29 * DAY; // 2026-11-07T00:00Z
const PREVIOUS_START = WINDOW_START - 30 * DAY; // 2026-10-08T00:00Z

let seq = 0;
// Raw insert: Mongoose treats createdAt as immutable and would overwrite it.
const insertUser = (createdAt: number, { verified = true, status = 'active' } = {}) =>
  User.collection.insertOne({
    email: `overview${++seq}@example.com`,
    name: 'Overview user',
    status,
    emailVerifiedAt: verified ? new Date(createdAt) : null,
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
  });

describe('changePercent', () => {
  it('rounds to one decimal, can be negative, null without a baseline', () => {
    expect(changePercent(9, 10)).toBe(-10);
    expect(changePercent(4, 3)).toBe(33.3);
    expect(changePercent(2, 3)).toBe(-33.3);
    expect(changePercent(5, 5)).toBe(0);
    expect(changePercent(5, 0)).toBeNull();
    expect(changePercent(0, 0)).toBeNull();
  });
});

describe('adminOverviewService.getOverview (users block, D1)', () => {
  it('returns zeros and 30 empty UTC days without users', async () => {
    const { users, generatedAt } = await adminOverviewService.getOverview(NOW);

    expect(generatedAt).toBe(NOW.toISOString());
    expect(users).toMatchObject({ total: 0, newLast30Days: 0, newPrevious30Days: 0, changePct: null });
    expect(users.daily).toHaveLength(30);
    expect(users.daily[0]).toEqual({ date: '2026-11-07', newUsers: 0, total: 0 });
    expect(users.daily[29]).toEqual({ date: '2026-12-06', newUsers: 0, total: 0 });
  });

  it('counts verified users only (blocked included) and splits the windows on UTC day edges', async () => {
    await insertUser(WINDOW_START); // first second of the last window
    await insertUser(WINDOW_START - 1000); // last second of the previous window
    await insertUser(PREVIOUS_START); // first second of the previous window
    await insertUser(PREVIOUS_START - 1000); // older: total only
    await insertUser(TODAY + 60_000, { status: 'blocked' }); // today, blocked still counts
    await insertUser(TODAY + 2 * 60_000, { verified: false }); // unverified: never counted
    await insertUser(NOW.getTime() + 60_000); // after "now": not yet

    const { users } = await adminOverviewService.getOverview(NOW);

    expect(users.total).toBe(5);
    expect(users.newLast30Days).toBe(2);
    expect(users.newPrevious30Days).toBe(2);
    expect(users.changePct).toBe(0);

    expect(users.daily[0]).toEqual({ date: '2026-11-07', newUsers: 1, total: 4 });
    expect(users.daily[1]).toEqual({ date: '2026-11-08', newUsers: 0, total: 4 });
    expect(users.daily[29]).toEqual({ date: '2026-12-06', newUsers: 1, total: 5 });
  });

  it('builds a cumulative series that ends at the total, with the change against the previous window', async () => {
    // Same spread as the dev TEST users: one every 3 days, 4..76 days ago.
    for (let i = 1; i <= 25; i++) await insertUser(NOW.getTime() - (i * 3 + 1) * DAY);

    const { users } = await adminOverviewService.getOverview(NOW);

    expect(users.total).toBe(25);
    expect(users.newLast30Days).toBe(9); // 4..28 days ago
    expect(users.newPrevious30Days).toBe(10); // 31..58 days ago
    expect(users.changePct).toBe(-10);
    expect(users.daily.reduce((sum, d) => sum + d.newUsers, 0)).toBe(9);
    expect(users.daily[29].total).toBe(25);
    for (let i = 1; i < users.daily.length; i++) {
      expect(users.daily[i].total).toBe(users.daily[i - 1].total + users.daily[i].newUsers);
    }
  });
});

describe('GET /admin/overview', () => {
  it('returns the users block to an admin', async () => {
    await insertUser(Date.now() - 2 * DAY);
    const { call } = await studio();

    const res = await call('get', '/overview').expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data.users).toMatchObject({ total: 1, newLast30Days: 1, newPrevious30Days: 0, changePct: null });
    expect(res.body.data.users.daily).toHaveLength(30);
    expect(res.body.data.users.daily[29].date).toBe(new Date().toISOString().slice(0, 10));
    expect(typeof res.body.data.generatedAt).toBe('string');
  });

  it('rejects any query parameter', async () => {
    const { call } = await studio();
    await call('get', '/overview?days=7').expect(400);
  });

  it('requires an admin', async () => {
    await request(app).get('/api/v1/admin/overview').expect(401);
  });
});
