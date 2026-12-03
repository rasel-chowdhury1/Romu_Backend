import bcrypt from 'bcrypt';
import request from 'supertest';
import app from '../../src/app';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import { ADMIN_PASSWORD, createAdmin } from '../helpers/admins';
import { Admin } from '../../src/app/modules/admin/admin.model';
import { User } from '../../src/app/modules/user/user.model';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { rehashOwnerAdmin } from '../../src/app/DB/rehashOwnerAdmin';
import { bcryptCostReport, describeDatabaseUrl } from '../../src/app/DB/bcryptCostReport';
import {
  BCRYPT_ROUNDS_DEFAULT,
  bcryptRounds,
  bcryptRoundsWarning,
  needsRehash,
} from '../../src/app/utils/passwordHash';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

// tests/setup/env.ts pins BCRYPT_SALT_ROUNDS=4, so cost 5 plays the role of
// the old, too-slow cost (20 in the real database).
const CONFIGURED = 4;
const OLD_COST = 5;
const roundsOf = (hash: string) => bcrypt.getRounds(hash);

const storedAdminHash = async (email: string) =>
  (await Admin.findOne({ email }).select('+password').lean())!.password;
const storedUserHash = async (email: string) =>
  (await User.findOne({ email }).select('+password').lean())!.password!;

// Write a hash made at OLD_COST straight to the collection (no pre-save hook).
const setOldCostAdminHash = async (email: string, password: string) =>
  Admin.collection.updateOne({ email }, { $set: { password: await bcrypt.hash(password, OLD_COST) } });
const setOldCostUserHash = async (email: string, password: string) =>
  User.collection.updateOne({ email }, { $set: { password: await bcrypt.hash(password, OLD_COST) } });

const adminLogin = (email: string, password: string) =>
  request(app).post('/api/v1/admin/auth/login').send({ email, password });

describe('passwordHash helpers', () => {
  it('uses BCRYPT_SALT_ROUNDS and flags hashes made at another cost', async () => {
    expect(bcryptRounds()).toBe(CONFIGURED);
    expect(needsRehash(await bcrypt.hash('x', CONFIGURED))).toBe(false);
    expect(needsRehash(await bcrypt.hash('x', OLD_COST))).toBe(true);
    expect(needsRehash('not-a-bcrypt-hash')).toBe(false);
    expect(needsRehash(undefined)).toBe(false);
  });

  it('warns at startup when the cost is outside 10–14 or not set', () => {
    for (const ok of ['10', '12', '14', 12]) expect(bcryptRoundsWarning(ok)).toBeNull();

    expect(bcryptRoundsWarning('20')).toMatch(/BCRYPT_SALT_ROUNDS=20 is outside 10–14.*slow/);
    expect(bcryptRoundsWarning('9')).toMatch(/BCRYPT_SALT_ROUNDS=9 is outside 10–14.*weaker/);
    expect(bcryptRoundsWarning('4')).toMatch(/outside 10–14/);
    // '' = set but empty (an unset key reads config, which is '4' in tests).
    for (const bad of ['', 'abc', '12.5', '3', '32']) {
      expect(bcryptRoundsWarning(bad)).toMatch(new RegExp(`unset or invalid.*using ${BCRYPT_ROUNDS_DEFAULT}`));
    }
  });
});

describe('admin sign-in upgrades an old-cost hash', () => {
  it('keeps the password valid and re-hashes it at the configured cost', async () => {
    await createAdmin('owner@romu.test');
    await setOldCostAdminHash('owner@romu.test', ADMIN_PASSWORD);
    expect(roundsOf(await storedAdminHash('owner@romu.test'))).toBe(OLD_COST);

    await adminLogin('owner@romu.test', ADMIN_PASSWORD).expect(200);

    const upgraded = await storedAdminHash('owner@romu.test');
    expect(roundsOf(upgraded)).toBe(CONFIGURED);
    expect(await bcrypt.compare(ADMIN_PASSWORD, upgraded)).toBe(true);

    // Same password still works; already current, so nothing changes again.
    await adminLogin('owner@romu.test', ADMIN_PASSWORD).expect(200);
    expect(await storedAdminHash('owner@romu.test')).toBe(upgraded);
  });

  it('does not touch the hash on a wrong password', async () => {
    await createAdmin('owner@romu.test');
    await setOldCostAdminHash('owner@romu.test', ADMIN_PASSWORD);
    const before = await storedAdminHash('owner@romu.test');

    await adminLogin('owner@romu.test', 'wrong-password').expect(401);
    expect(await storedAdminHash('owner@romu.test')).toBe(before);
  });

  it('unknown email and wrong password give the same 401', async () => {
    await createAdmin('owner@romu.test');
    const unknown = await adminLogin('nobody@romu.test', ADMIN_PASSWORD).expect(401);
    const wrong = await adminLogin('owner@romu.test', 'wrong-password').expect(401);
    expect(unknown.body.message).toBe(wrong.body.message);
  });
});

describe('app sign-in upgrades an old-cost hash', () => {
  it('keeps the password valid and re-hashes it at the configured cost', async () => {
    await createVerifiedUser('natasha@example.com');
    await setOldCostUserHash('natasha@example.com', PASSWORD);

    await authServices.login({ email: 'natasha@example.com', password: PASSWORD });

    const upgraded = await storedUserHash('natasha@example.com');
    expect(roundsOf(upgraded)).toBe(CONFIGURED);
    expect(await bcrypt.compare(PASSWORD, upgraded)).toBe(true);
    await authServices.login({ email: 'natasha@example.com', password: PASSWORD });
  });

  it('does not touch the hash on a wrong password', async () => {
    await createVerifiedUser('natasha@example.com');
    await setOldCostUserHash('natasha@example.com', PASSWORD);
    const before = await storedUserHash('natasha@example.com');

    await expect(authServices.login({ email: 'natasha@example.com', password: 'Wrong123' })).rejects.toThrow(
      'Password does not match',
    );
    expect(await storedUserHash('natasha@example.com')).toBe(before);
  });
});

describe('bcryptCostReport (npm run check:bcrypt-costs)', () => {
  it('counts hashes per cost without writing anything', async () => {
    await createAdmin('owner@romu.test');
    await createAdmin('editor@romu.test');
    await setOldCostAdminHash('editor@romu.test', ADMIN_PASSWORD);
    await createVerifiedUser('natasha@example.com');
    const adminsBefore = await Admin.find().select('+password').lean();

    const report = await bcryptCostReport();
    expect(report.configuredRounds).toBe(CONFIGURED);
    expect(report.admins).toEqual({
      total: 2,
      hashes: [
        { cost: '$2b$04$', count: 1 },
        { cost: '$2b$05$', count: 1 },
      ],
    });
    expect(report.users).toEqual({ total: 1, hashes: [{ cost: '$2b$04$', count: 1 }] });
    expect(report.liveVerificationCodes).toEqual([]);
    expect(await Admin.find().select('+password').lean()).toEqual(adminsBefore);
  });

  it('describes the database without credentials', () => {
    expect(describeDatabaseUrl('mongodb+srv://u:secret@cluster0.abc.mongodb.net/romu?retryWrites=true')).toBe(
      'cluster0.abc.mongodb.net/romu',
    );
    expect(describeDatabaseUrl('mongodb://127.0.0.1:27018/romu?directConnection=true')).toBe('127.0.0.1:27018/romu');
    expect(describeDatabaseUrl('mongodb://host')).toBe('host/(default)');
    expect(describeDatabaseUrl(undefined)).toBe('(DATABASE_URL not set)');
  });
});

describe('rehashOwnerAdmin (npm run migrate:rehash-owner)', () => {
  const owner = { email: 'owner@romu.test', password: ADMIN_PASSWORD };

  it('needs ADMIN_EMAIL and ADMIN_PASSWORD, and the admin', async () => {
    expect((await rehashOwnerAdmin({ email: '', password: '' })).status).toBe('missing_env');
    expect((await rehashOwnerAdmin(owner)).status).toBe('not_found');
  });

  it('dry run verifies but writes nothing', async () => {
    await createAdmin(owner.email);
    await setOldCostAdminHash(owner.email, owner.password);
    const before = await storedAdminHash(owner.email);

    const result = await rehashOwnerAdmin({ ...owner, dryRun: true });
    expect(result).toEqual({ status: 'would_rehash', email: owner.email, fromRounds: OLD_COST, toRounds: CONFIGURED });
    expect(await storedAdminHash(owner.email)).toBe(before);
  });

  it('leaves the hash alone when ADMIN_PASSWORD is not the current password', async () => {
    await createAdmin(owner.email);
    await setOldCostAdminHash(owner.email, owner.password);
    const before = await storedAdminHash(owner.email);

    expect((await rehashOwnerAdmin({ ...owner, password: 'not-the-password' })).status).toBe('password_mismatch');
    expect(await storedAdminHash(owner.email)).toBe(before);
  });

  it('re-hashes the same password, then is a no-op', async () => {
    await createAdmin(owner.email);
    await setOldCostAdminHash(owner.email, owner.password);

    expect(await rehashOwnerAdmin({ ...owner, email: ' OWNER@romu.test ' })).toEqual({
      status: 'rehashed',
      email: owner.email,
      fromRounds: OLD_COST,
      toRounds: CONFIGURED,
    });
    const upgraded = await storedAdminHash(owner.email);
    expect(roundsOf(upgraded)).toBe(CONFIGURED);

    // Sign-in with the unchanged password works.
    await adminLogin(owner.email, owner.password).expect(200);

    expect((await rehashOwnerAdmin(owner)).status).toBe('up_to_date');
    expect(await storedAdminHash(owner.email)).toBe(upgraded);
  });
});
