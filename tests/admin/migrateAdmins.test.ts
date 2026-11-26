import bcrypt from 'bcrypt';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createAdmin, loginAdmin } from '../helpers/admins';
import { migrateAdmins } from '../../src/app/DB/migrateAdmins';
import createDefaultAdmin from '../../src/app/DB/createDefaultAdmin';
import { Admin } from '../../src/app/modules/admin/admin.model';
import { User } from '../../src/app/modules/user/user.model';
import { AuthSession } from '../../src/app/modules/authSession/authSession.model';

// Legacy documents as the old code stored them (role was in the schema then).
const legacyUser = async (doc: Record<string, unknown>) => {
  const { insertedId } = await User.collection.insertOne({
    status: 'active',
    emailVerifiedAt: new Date(),
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    ...doc,
  });
  return insertedId;
};

const hash = (password: string) => bcrypt.hash(password, 4);

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('npm run migrate:admins', () => {
  it('copies role:admin users into admins as owners, keeping their password', async () => {
    const id = await legacyUser({ name: 'Old Admin', email: 'Old@Romu.test', role: 'admin', password: await hash('legacy-pass-1') });
    await AuthSession.create({ userId: id, refreshTokenHash: 'h', expiresAt: new Date(Date.now() + 1e9) });
    await legacyUser({ name: 'Natasha', email: 'natasha@example.com', role: 'user', password: await hash('Secret123') });

    const summary = await migrateAdmins();

    expect(summary).toEqual({ found: 1, created: 1, alreadyAdmin: 0, removedUsers: 1, roleUnset: 1 });
    const admin = await Admin.findOne({ email: 'old@romu.test' }).lean();
    expect(admin).toMatchObject({ name: 'Old Admin', role: 'owner', isActive: true });
    expect(admin!.createdAt).toEqual(new Date('2025-01-01'));

    // The old user and its sessions are gone; the app user stays, without role.
    expect(await User.exists({ _id: id })).toBeNull();
    expect(await AuthSession.countDocuments({ userId: id })).toBe(0);
    const appUser = await User.collection.findOne({ email: 'natasha@example.com' });
    expect(appUser).not.toHaveProperty('role');

    // Same password, now through the Studio login.
    await loginAdmin('old@romu.test', false, 'legacy-pass-1');
  });

  it('is idempotent: a second run changes nothing', async () => {
    await legacyUser({ email: 'old@romu.test', role: 'admin', password: await hash('legacy-pass-1') });
    await migrateAdmins();
    const admins = await Admin.find().lean();

    await expect(migrateAdmins()).resolves.toEqual({
      found: 0,
      created: 0,
      alreadyAdmin: 0,
      removedUsers: 0,
      roleUnset: 0,
    });
    expect(await Admin.find().lean()).toEqual(admins);
  });

  it('leaves an existing admin with the same email untouched, and still removes the user', async () => {
    const existing = await createAdmin('owner@romu.test', { name: 'Seeded owner' });
    await legacyUser({ email: 'owner@romu.test', role: 'admin', password: await hash('legacy-pass-1') });

    await expect(migrateAdmins()).resolves.toMatchObject({ found: 1, created: 0, alreadyAdmin: 1, removedUsers: 1 });
    const admin = await Admin.findById(existing._id).select('+password').lean();
    expect(admin!.name).toBe('Seeded owner');
    expect(await bcrypt.compare('legacy-pass-1', admin!.password)).toBe(false);
    expect(await User.countDocuments()).toBe(0);
  });

  it('blocked legacy admins become inactive; password-less ones get an unusable hash', async () => {
    await legacyUser({ email: 'blocked@romu.test', role: 'admin', status: 'blocked', password: await hash('x-pass-123') });
    await legacyUser({ email: 'social@romu.test', role: 'admin' });

    await migrateAdmins();

    expect((await Admin.findOne({ email: 'blocked@romu.test' }))!.isActive).toBe(false);
    const social = await Admin.findOne({ email: 'social@romu.test' }).select('+password').lean();
    expect(social!.password).toMatch(/^\$2[aby]\$/);
  });
});

describe('createDefaultAdmin (boot)', () => {
  it('creates the owner Admin from ADMIN_EMAIL / ADMIN_PASSWORD when there is none', async () => {
    await createDefaultAdmin();
    const admin = await Admin.findOne({ email: 'owner@romu.test' });
    expect(admin!.role).toBe('owner');
    expect(await User.countDocuments()).toBe(0);

    await createDefaultAdmin();
    expect(await Admin.countDocuments()).toBe(1);
  });

  it('does nothing when any admin exists', async () => {
    await createAdmin('someone@romu.test');
    await createDefaultAdmin();
    expect(await Admin.countDocuments()).toBe(1);
  });
});
