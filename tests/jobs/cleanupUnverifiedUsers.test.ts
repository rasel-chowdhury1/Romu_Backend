import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { cleanupUnverifiedUsers } from '../../src/app/jobs/cleanupUnverifiedUsers';
import { userService } from '../../src/app/modules/user/user.service';
import { User } from '../../src/app/modules/user/user.model';
import { VerificationCode } from '../../src/app/modules/verificationCode/verificationCode.model';

const HOUR = 60 * 60 * 1000;

// createdAt is immutable through Mongoose; backdate via the raw collection.
const backdate = (id: Types.ObjectId, hoursAgo: number) =>
  User.collection.updateOne({ _id: id }, { $set: { createdAt: new Date(Date.now() - hoursAgo * HOUR) } });

const unverified = async (email: string, hoursAgo: number, extra: Record<string, unknown> = {}) => {
  const user = await User.create({ email, password: 'Secret123', ...extra });
  await backdate(user._id, hoursAgo);
  return user;
};

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('unverified-user cleanup job', () => {
  it('deletes unverified users older than 48h, with the deleteAccount cascade', async () => {
    const stale = await unverified('stale@example.com', 49);
    await VerificationCode.create({
      userId: stale._id,
      purpose: 'email_verify',
      codeHash: 'hash',
      expiresAt: new Date(Date.now() + HOUR),
    });

    await expect(cleanupUnverifiedUsers()).resolves.toEqual({ deleted: 1, failed: 0 });

    expect(await User.exists({ _id: stale._id })).toBeNull();
    expect(await VerificationCode.countDocuments({ userId: stale._id })).toBe(0);
  });

  it('keeps recent signups, verified users, admins and legacy documents', async () => {
    await unverified('recent@example.com', 47);
    await unverified('verified@example.com', 100, { emailVerifiedAt: new Date() });
    await unverified('admin@example.com', 100, { role: 'admin' });
    // Pre-migration document: no emailVerifiedAt field at all.
    await User.collection.insertOne({
      email: 'legacy@example.com',
      role: 'user',
      status: 'active',
      createdAt: new Date(Date.now() - 1000 * HOUR),
    });

    await expect(cleanupUnverifiedUsers()).resolves.toEqual({ deleted: 0, failed: 0 });
    expect(await User.countDocuments()).toBe(4);
  });

  it('skips a user who verified between the query and the delete', async () => {
    const user = await unverified('late@example.com', 49);
    await User.updateOne({ _id: user._id }, { emailVerifiedAt: new Date() });

    await expect(userService.deleteAccount(user._id, { onlyIfUnverified: true })).resolves.toBe(false);
    expect(await User.exists({ _id: user._id })).toBeTruthy();
  });
});
