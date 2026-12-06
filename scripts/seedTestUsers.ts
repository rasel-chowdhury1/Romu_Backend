/* eslint-disable no-console */
// DEV ONLY: sample app users for the Content Studio Users page (U1/U2).
//
//   npm run seed:test-users         creates 25 users test.user01@example.com … test.user25@example.com
//   npm run seed:test-users:clean   deletes every user whose email is test.<anything>@example.com
//
// Refuses to run when NODE_ENV=production. Every user is verified, has the
// password below (so the app login can be used to test block → sign-out),
// and a name starting with "TEST ". Activity fields (stats, lastActiveAt,
// createdAt, country) are written straight to the model as dev data. Three
// users are blocked through userService.updateUserStatus (transaction +
// audit entry, attributed to the owner admin).
//
// Re-running is safe: emails that already exist are skipped. --clean goes
// through userService.deleteAccount (the full cascade) and touches no other
// user; audit_logs entries stay (logs outlive the entity by design).
import mongoose from 'mongoose';
import config from '../src/app/config';
import { describeDatabaseUrl } from '../src/app/DB/bcryptCostReport';
import { Admin } from '../src/app/modules/admin/admin.model';
import { ADMIN_ROLE } from '../src/app/modules/admin/admin.constants';
import { User } from '../src/app/modules/user/user.model';
import { USER_STATUS } from '../src/app/modules/user/user.constants';
import { userService } from '../src/app/modules/user/user.service';
import { toLocalDate } from '../src/app/modules/practiceSession/streak';

export const TEST_USER_PASSWORD = 'TestUser123';
// Only these emails are ever created or deleted by this script.
const TEST_EMAIL = /^test\.[^@\s]+@example\.com$/;
const DAY = 24 * 60 * 60 * 1000;

const FIRST = ['Agnė', 'Jonas', 'Rūta', 'Lukas', 'Eglė', 'Mantas', 'Ieva', 'Tomas', 'Greta', 'Paulius', 'Laura', 'Darius', 'Monika'];
const LAST = ['Kazlauskaitė', 'Petrauskas', 'Jankauskienė', 'Stankevičius', 'Vasiliauskaitė', 'Žukauskas', 'Butkutė'];
const COUNTRIES = ['LT', 'LV', 'EE', 'DE', 'GB', 'PL', undefined];
const TIMEZONES = ['Europe/Vilnius', 'Europe/Riga', 'Europe/Tallinn', 'Europe/Berlin', 'Europe/London', 'Europe/Warsaw', 'UTC'];
const BLOCKED = new Set([4, 11, 19]);
const COUNT = 25;

const pad = (n: number) => String(n).padStart(2, '0');

const seed = async () => {
  const owner = await Admin.findOne({ role: ADMIN_ROLE.OWNER, isActive: true }).select('_id');
  if (!owner) throw new Error('No active owner admin: start the server once or run `npm run seed` first.');
  const adminId = owner._id.toString();

  const now = Date.now();
  let created = 0;

  for (let i = 1; i <= COUNT; i++) {
    const email = `test.user${pad(i)}@example.com`;
    if (!TEST_EMAIL.test(email)) throw new Error(`Unexpected email ${email}; aborting.`);
    if (await User.exists({ email })) {
      console.log(`skip (exists): ${email}`);
      continue;
    }

    const timezone = TIMEZONES[i % TIMEZONES.length];
    const country = COUNTRIES[i % COUNTRIES.length];
    const neverActive = i % 9 === 0;
    const user = await User.create({
      // One user without a name, to check the "—" fallback.
      name: i === 7 ? '' : `TEST ${FIRST[i % FIRST.length]} ${LAST[i % LAST.length]}`,
      email,
      password: TEST_USER_PASSWORD,
      emailVerifiedAt: new Date(now - (i * 3 + 1) * DAY),
      timezone,
      ...(country && { country }),
    });

    // Some keep a live streak (practised today or yesterday), some missed days.
    const daysSincePractice = neverActive ? null : i % 4 === 0 ? 0 : i % 4 === 1 ? 1 : 3 + (i % 5);
    const totalSessions = neverActive ? 0 : (i * 7) % 60 + 1;
    // Raw collection: Mongoose treats createdAt as immutable and would drop it.
    await User.collection.updateOne(
      { _id: user._id },
      {
        $set: {
          createdAt: new Date(now - (i * 3 + 1) * DAY),
          ...(neverActive ? {} : { lastActiveAt: new Date(now - (i % 6) * DAY - i * 60 * 60 * 1000) }),
          stats: {
            currentStreak: daysSincePractice === null ? 0 : (i % 6) + 1,
            bestStreak: daysSincePractice === null ? 0 : (i % 6) + 4,
            lastPracticeDate: daysSincePractice === null ? null : toLocalDate(new Date(now - daysSincePractice * DAY), timezone),
            totalSessions,
            totalSeconds: totalSessions * (300 + (i % 4) * 120),
          },
        },
      },
    );

    if (BLOCKED.has(i)) await userService.updateUserStatus(user._id.toString(), USER_STATUS.BLOCKED, adminId);
    created++;
    console.log(`created: ${email}${BLOCKED.has(i) ? ' (blocked)' : ''}`);
  }

  console.log(`Done: ${created} created. Password for every test user: ${TEST_USER_PASSWORD}`);
};

const clean = async () => {
  const users = await User.find({ email: TEST_EMAIL }).select('_id email').lean();
  if (!users.length) {
    console.log('Nothing to clean: no user email matches test.*@example.com.');
    return;
  }
  // Guard against a regex mistake: re-check every match.
  if (users.some((u) => !TEST_EMAIL.test(u.email))) throw new Error('Unexpected match; aborting.');

  for (const u of users) {
    await userService.deleteAccount(u._id);
    console.log(`deleted: ${u.email}`);
  }
  console.log(`Done: ${users.length} user(s) deleted.`);
};

// Exported for tests (tests/admin/adminUsersSubscription.test.ts runs it on the in-memory DB).
export const seedTestUsers = { seed, clean };

if (require.main === module) {
  (async () => {
    const isClean = process.argv.includes('--clean');
    const env = config.NODE_ENV ?? '(unset)';
    console.log(`Environment: NODE_ENV=${env}  database=${describeDatabaseUrl(config.database_url)}`);
    if (String(config.NODE_ENV).toLowerCase() === 'production') {
      console.error('Refusing to run: NODE_ENV is production. This script is for development data only.');
      process.exit(1);
    }

    try {
      await mongoose.connect(config.database_url as string);
      await (isClean ? clean() : seed());
      await mongoose.disconnect();
    } catch (err) {
      console.error(`${isClean ? 'Clean' : 'Seed'} failed:`, err instanceof Error ? err.message : err);
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}
