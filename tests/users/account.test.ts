import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { userService } from '../../src/app/modules/user/user.service';
import { User } from '../../src/app/modules/user/user.model';
import { Favorite } from '../../src/app/modules/favorite/favorite.model';
import { PracticeSession } from '../../src/app/modules/practiceSession/practiceSession.model';
import { VerificationCode } from '../../src/app/modules/verificationCode/verificationCode.model';
import { UserDevice } from '../../src/app/modules/userDevice/userDevice.model';
import { AuthSession } from '../../src/app/modules/authSession/authSession.model';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';
import { Payment } from '../../src/app/modules/payment/payment.model';

const login = async (email: string) =>
  (await authServices.login({ email, password: PASSWORD, device: { platform: 'ios' } })).accessToken;

// Everything SCHEMA.md says hangs off a user.
const giveUserData = async (userId: Types.ObjectId, tag: string) => {
  const practiceId = new Types.ObjectId();
  await Favorite.create({ userId, practiceId });
  await PracticeSession.create({
    userId,
    practiceId,
    clientSessionId: `session-${tag}`,
    startedAt: new Date(),
  });
  await VerificationCode.create({
    userId,
    purpose: 'password_reset',
    codeHash: 'hash',
    expiresAt: new Date(Date.now() + 60_000),
  });
  const subscription = await Subscription.create({
    userId,
    plan: 'monthly',
    store: 'apple',
    originalTransactionId: `orig-${tag}`,
    status: 'active',
    currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    startedAt: new Date(),
    environment: 'production',
  });
  await Payment.create({
    subscriptionId: subscription._id,
    userId,
    customerEmail: `${tag}@example.com`,
    store: 'apple',
    storeTransactionId: `txn-${tag}`,
    type: 'new',
    plan: 'monthly',
    grossCents: 999,
    storeFeeCents: 150,
    netCents: 849,
    currency: 'EUR',
    occurredAt: new Date(),
  });
};

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('DELETE /users/me', () => {
  it('requires { confirm: "DELETE" }', async () => {
    await createVerifiedUser('a@example.com');
    const token = await login('a@example.com');

    await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirm: 'delete' })
      .expect(400);
    expect(await User.countDocuments()).toBe(1);
  });

  it('runs the full cascade and leaves other users untouched', async () => {
    const doomed = await createVerifiedUser('doomed@example.com');
    const other = await createVerifiedUser('other@example.com');
    await giveUserData(doomed._id, 'doomed');
    await giveUserData(other._id, 'other');
    const token = await login('doomed@example.com');
    await login('other@example.com');

    await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirm: 'DELETE' })
      .expect(200);

    const gone = { userId: doomed._id };
    expect(await User.exists({ _id: doomed._id })).toBeNull();
    for (const model of [Favorite, PracticeSession, VerificationCode, UserDevice, AuthSession]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(await (model as any).countDocuments(gone)).toBe(0);
    }

    // Billing records stay, detached from the user (tax).
    const sub = await Subscription.findOne({ originalTransactionId: 'orig-doomed' });
    const payment = await Payment.findOne({ storeTransactionId: 'txn-doomed' });
    expect(sub!.userId).toBeNull();
    expect(payment!.userId).toBeNull();
    expect(payment!.customerEmail).toBe('doomed@example.com');

    // The other user's data is intact.
    const kept = { userId: other._id };
    expect(await Favorite.countDocuments(kept)).toBe(1);
    expect(await AuthSession.countDocuments(kept)).toBe(1);
    expect((await Payment.findOne({ storeTransactionId: 'txn-other' }))!.userId).toEqual(other._id);

    // The deleted user's token no longer works.
    await request(app).get('/api/v1/users/my-profile').set('Authorization', `Bearer ${token}`).expect(401);
  });

  it('rolls back completely if a step fails', async () => {
    const user = await createVerifiedUser('a@example.com');
    await giveUserData(user._id, 'a');
    const spy = jest.spyOn(Payment, 'updateMany').mockRejectedValueOnce(new Error('boom'));

    await expect(userService.deleteAccount(user._id)).rejects.toThrow('boom');

    expect(await User.exists({ _id: user._id })).toBeTruthy();
    expect(await Favorite.countDocuments({ userId: user._id })).toBe(1);
    expect((await Subscription.findOne({ originalTransactionId: 'orig-a' }))!.userId).toEqual(user._id);
    spy.mockRestore();
  });
});

describe('avatar files', () => {
  const uploads = path.join(process.cwd(), 'public', 'uploads', 'profile');

  it('deletes the avatar under public/uploads', async () => {
    fs.mkdirSync(uploads, { recursive: true });
    const file = path.join(uploads, `test-avatar-${Date.now()}.jpg`);
    fs.writeFileSync(file, 'x');
    const user = await createVerifiedUser('a@example.com');
    await User.updateOne({ _id: user._id }, { avatarUrl: `/uploads/profile/${path.basename(file)}` });

    await userService.deleteAccount(user._id);

    expect(fs.existsSync(file)).toBe(false);
  });

  it('never deletes a file outside public/uploads (path traversal)', async () => {
    const canary = path.join(process.cwd(), `traversal-canary-${Date.now()}.txt`);
    fs.writeFileSync(canary, 'keep me');
    try {
      const user = await createVerifiedUser('a@example.com');
      await User.updateOne({ _id: user._id }, { avatarUrl: `/../${path.basename(canary)}` });

      await userService.deleteAccount(user._id);

      expect(fs.existsSync(canary)).toBe(true);
    } finally {
      fs.rmSync(canary, { force: true });
    }
  });

  it('ignores avatarUrl sent in the profile-update body', async () => {
    await createVerifiedUser('a@example.com');
    const token = await login('a@example.com');

    await request(app)
      .patch('/api/v1/users/update-my-profile')
      .set('Authorization', `Bearer ${token}`)
      .field('data', JSON.stringify({ name: 'New name', avatarUrl: '/../.env' }))
      .expect(200);

    const user = await User.findOne({ email: 'a@example.com' });
    expect(user!.name).toBe('New name');
    expect(user!.avatarUrl).toBe('');
  });
});

describe('PATCH /users/me/onboarding', () => {
  it('saves a valid goal and rejects unknown ones', async () => {
    await createVerifiedUser('a@example.com');
    const token = await login('a@example.com');

    await request(app)
      .patch('/api/v1/users/me/onboarding')
      .set('Authorization', `Bearer ${token}`)
      .send({ goal: 'racing_thoughts' })
      .expect(200);
    expect((await User.findOne({ email: 'a@example.com' }))!.onboardingGoal).toBe('racing_thoughts');

    await request(app)
      .patch('/api/v1/users/me/onboarding')
      .set('Authorization', `Bearer ${token}`)
      .send({ goal: 'world_domination' })
      .expect(400);
  });
});
