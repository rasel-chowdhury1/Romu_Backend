import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser } from '../helpers/users';
import { studio } from '../helpers/admins';
import { User } from '../../src/app/modules/user/user.model';
import { toPublicMediaUrl } from '../../src/app/storage';
import { ADMIN_USERS_MAX_LIMIT } from '../../src/app/modules/adminUsers/adminUsers.constants';
import { adminUsersService } from '../../src/app/modules/adminUsers/adminUsers.service';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

// The only keys a row may have (allow-list).
const ROW_KEYS = [
  'avatarUrl',
  'blockedAt',
  'country',
  'createdAt',
  'currentSubscription', // M3
  'email',
  'emailVerifiedAt',
  'id',
  'language',
  'lastActiveAt',
  'name',
  'onboardingGoal',
  'plan', // M3
  'stats',
  'status',
  'subscriptionStatus', // M3
  'timezone',
].sort();

const AVATAR_KEY = 'public/avatars/3f2b6c1e-1111-4a4a-9a9a-123456789abc.jpg';

// A user with every sensitive field populated.
const createSensitiveUser = async (email = 'natasha@example.com') => {
  const user = await createVerifiedUser(email);
  await User.updateOne(
    { _id: user._id },
    {
      avatarUrl: AVATAR_KEY,
      appAccountToken: '7d1c2a51-5a7a-4c2e-9d55-0d6c2b0b9e11',
      socialAccounts: [{ provider: 'google', providerUserId: 'google-sub-123', providerEmail: 'natasha@gmail.com' }],
      country: 'LT',
      lastActiveAt: new Date(),
    },
  );
  return user;
};

describe('GET /admin/users: response shape', () => {
  it('returns only allow-listed fields, never secrets, with a public avatar URL', async () => {
    const user = await createSensitiveUser();
    const { call } = await studio();

    const res = await call('get', '/users').expect(200);
    const [row] = res.body.data;

    expect(Object.keys(row).sort()).toEqual(ROW_KEYS);
    expect(row).toMatchObject({
      id: String(user._id),
      email: 'natasha@example.com',
      status: 'active',
      country: 'LT',
      avatarUrl: toPublicMediaUrl(AVATAR_KEY),
    });
    expect(row.avatarUrl).not.toBe(AVATAR_KEY);
    expect(Object.keys(row.stats).sort()).toEqual(
      ['bestStreak', 'currentStreak', 'lastPracticeDate', 'totalSeconds', 'totalSessions'].sort(),
    );

    const body = JSON.stringify(res.body);
    for (const secret of ['password', '$2b$', 'appAccountToken', '7d1c2a51', 'socialAccounts', 'google-sub-123', 'notificationPreferences', '__v']) {
      expect(body).not.toContain(secret);
    }
  });

  it('returns avatarUrl null when the user has no avatar', async () => {
    await createVerifiedUser();
    const { call } = await studio();
    const res = await call('get', '/users').expect(200);
    expect(res.body.data[0].avatarUrl).toBeNull();
  });

  it('shows the effective streak: 0 once a day was missed in the user timezone', async () => {
    const live = await createVerifiedUser('live@example.com');
    const stale = await createVerifiedUser('stale@example.com');
    const stats = (lastPracticeDate: string) => ({ currentStreak: 5, bestStreak: 7, lastPracticeDate, totalSessions: 9, totalSeconds: 600 });
    await User.updateOne({ _id: live._id }, { timezone: 'Europe/Vilnius', stats: stats('2026-12-04') });
    await User.updateOne({ _id: stale._id }, { timezone: 'Europe/Vilnius', stats: stats('2026-12-02') });

    // 2026-12-05 10:00 in Vilnius: yesterday keeps the streak, three days ago doesn't.
    const { data } = await adminUsersService.listUsers({ sort: 'email' }, new Date('2026-12-05T08:00:00Z'));
    const byEmail = Object.fromEntries(data.map((u) => [u.email, u.stats]));
    expect(byEmail['live@example.com']).toMatchObject({ currentStreak: 5, bestStreak: 7 });
    expect(byEmail['stale@example.com']).toMatchObject({ currentStreak: 0, bestStreak: 7, totalSessions: 9 });
  });
});

describe('GET /admin/users: query validation', () => {
  it('rejects fields, unknown filters and operator injection (400), so no projection can reveal the hash', async () => {
    await createSensitiveUser();
    const { call } = await studio();

    for (const qs of [
      'fields=password',
      'fields=%2Bpassword',
      'password=x',
      'appAccountToken=7d1c',
      'email[$ne]=x',
      'status[$ne]=blocked',
      'sort=password',
      'sort=-appAccountToken',
    ]) {
      const res = await call('get', `/users?${qs}`).expect(400);
      expect(JSON.stringify(res.body)).not.toContain('$2b$');
    }
  });

  it('caps the page size and validates page / limit / status', async () => {
    const { call } = await studio();
    await call('get', `/users?limit=${ADMIN_USERS_MAX_LIMIT + 1}`).expect(400);
    await call('get', '/users?limit=0').expect(400);
    await call('get', '/users?limit=abc').expect(400);
    await call('get', '/users?page=0').expect(400);
    await call('get', '/users?status=deleted').expect(400);
    await call('get', `/users?searchTerm=${'x'.repeat(101)}`).expect(400);

    const ok = await call('get', `/users?limit=${ADMIN_USERS_MAX_LIMIT}`).expect(200);
    expect(ok.body.meta.limit).toBe(ADMIN_USERS_MAX_LIMIT);
  });
});

describe('GET /admin/users: search, filter, sort, paging', () => {
  it('filters status exactly (not as a regex) and searches name/email literally', async () => {
    await createVerifiedUser('jonas@example.com');
    const blocked = await createVerifiedUser('ruta@example.com');
    await User.updateOne({ _id: blocked._id }, { status: 'blocked', blockedAt: new Date() });
    await createVerifiedUser('a.b@example.com');
    const { call } = await studio();

    const onlyBlocked = await call('get', '/users?status=blocked').expect(200);
    expect(onlyBlocked.body.data.map((u: { email: string }) => u.email)).toEqual(['ruta@example.com']);

    const active = await call('get', '/users?status=active').expect(200);
    expect(active.body.meta.total).toBe(2);

    // "." is literal, not "any character"
    const literal = await call('get', '/users?searchTerm=a.b').expect(200);
    expect(literal.body.data.map((u: { email: string }) => u.email)).toEqual(['a.b@example.com']);

    const caseInsensitive = await call('get', '/users?searchTerm=JONAS').expect(200);
    expect(caseInsensitive.body.meta.total).toBe(1);
  });

  it('sorts by an allowed field and pages with meta', async () => {
    for (const name of ['c', 'a', 'b']) {
      const u = await createVerifiedUser(`${name}@example.com`);
      await User.updateOne({ _id: u._id }, { name });
    }
    const { call } = await studio();

    const byName = await call('get', '/users?sort=name&limit=2&page=1').expect(200);
    expect(byName.body.data.map((u: { name: string }) => u.name)).toEqual(['a', 'b']);
    expect(byName.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPage: 2 });

    const page2 = await call('get', '/users?sort=name&limit=2&page=2').expect(200);
    expect(page2.body.data.map((u: { name: string }) => u.name)).toEqual(['c']);

    const newestFirst = await call('get', '/users').expect(200);
    expect(newestFirst.body.data.map((u: { email: string }) => u.email)).toEqual([
      'b@example.com',
      'a@example.com',
      'c@example.com',
    ]);
    expect(newestFirst.body.meta).toEqual({ page: 1, limit: 10, total: 3, totalPage: 1 });
  });
});
