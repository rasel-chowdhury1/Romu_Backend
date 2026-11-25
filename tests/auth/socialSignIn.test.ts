import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';

// No network: token verification is replaced; each test sets the identity
// the provider "returns".
jest.mock('../../src/app/modules/auth/socialAuth.verify', () => ({
  socialVerify: { apple: jest.fn(), google: jest.fn() },
}));

import request from 'supertest';
import app from '../../src/app';
import AppError from '../../src/app/error/AppError';
import { socialVerify } from '../../src/app/modules/auth/socialAuth.verify';
import { socialAuthService } from '../../src/app/modules/auth/socialAuth.service';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { User } from '../../src/app/modules/user/user.model';
import { AuthSession } from '../../src/app/modules/authSession/authSession.model';

const apple = socialVerify.apple as jest.Mock;
const google = socialVerify.google as jest.Mock;

const appleIdentity = (extra: Record<string, unknown> = {}) => ({
  provider: 'apple',
  providerUserId: '001234.apple-sub',
  email: 'natasha@privaterelay.appleid.com',
  emailVerified: true,
  ...extra,
});
const googleIdentity = (extra: Record<string, unknown> = {}) => ({
  provider: 'google',
  providerUserId: 'google-sub-42',
  email: 'natasha@example.com',
  emailVerified: true,
  name: 'Natasha K',
  ...extra,
});

const signIn = (provider: 'apple' | 'google', extra: Record<string, unknown> = {}) =>
  socialAuthService.socialSignIn({ provider, idToken: 'token', ...extra });

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(async () => {
  await clearTestDb();
  apple.mockReset();
  google.mockReset();
});
afterAll(disconnectTestDb);

describe('new users', () => {
  it('creates a verified, password-less user on first Apple sign-in, keeping the name the app forwards', async () => {
    apple.mockResolvedValue(appleIdentity());

    const result = await signIn('apple', { name: 'Natasha Kazlauskaitė', device: { platform: 'ios' } });

    expect(result.isNewUser).toBe(true);
    expect(result.deviceId).toBeTruthy();
    const user = await User.findOne({ email: 'natasha@privaterelay.appleid.com' }).select('+password');
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user!.password).toBeUndefined();
    expect(user!.name).toBe('Natasha Kazlauskaitė');
    expect(user!.socialAccounts).toHaveLength(1);
    expect(await AuthSession.countDocuments({ userId: user!._id })).toBe(1);
  });

  it('matches later Apple sign-ins by sub, even without email or name', async () => {
    apple.mockResolvedValueOnce(appleIdentity());
    const first = await signIn('apple', { name: 'Natasha' });

    apple.mockResolvedValueOnce(appleIdentity({ email: undefined }));
    const again = await signIn('apple');

    expect(again.isNewUser).toBe(false);
    expect(again.user._id).toEqual(first.user._id);
    expect((await User.findById(first.user._id))!.name).toBe('Natasha');
    expect(await User.countDocuments()).toBe(1);
  });

  it('uses the Google name from the token', async () => {
    google.mockResolvedValue(googleIdentity());
    const result = await signIn('google');
    expect(result.user.name).toBe('Natasha K');
  });

  it('refuses to create an account without an email', async () => {
    apple.mockResolvedValue(appleIdentity({ email: undefined }));
    await expect(signIn('apple')).rejects.toThrow(/No email address was shared/);
    expect(await User.countDocuments()).toBe(0);
  });

  it('works over HTTP and returns 201 for a new account', async () => {
    google.mockResolvedValue(googleIdentity());
    const res = await request(app)
      .post('/api/v1/auth/social')
      .send({ provider: 'google', idToken: 'token', device: { platform: 'android' } })
      .expect(201);
    expect(res.body.data).toMatchObject({ isNewUser: true });
    expect(res.body.data).toHaveProperty('refreshToken');
  });
});

describe('account linking', () => {
  it('links Google to an existing verified email/password account; both methods keep working', async () => {
    const existing = await createVerifiedUser('natasha@example.com');
    google.mockResolvedValue(googleIdentity());

    const result = await signIn('google');

    expect(result.isNewUser).toBe(false);
    expect(result.user._id).toEqual(existing._id);
    expect((await User.findById(existing._id))!.socialAccounts).toHaveLength(1);
    await expect(
      authServices.login({ email: 'natasha@example.com', password: PASSWORD }),
    ).resolves.toHaveProperty('accessToken');
  });

  it('links to an unverified signup, verifies it, and removes its pending password (pre-hijack)', async () => {
    await User.create({ email: 'natasha@example.com', password: 'Attacker123' });
    google.mockResolvedValue(googleIdentity());

    await signIn('google');

    const user = await User.findOne({ email: 'natasha@example.com' }).select('+password');
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user!.password).toBeUndefined();
    await expect(
      authServices.login({ email: 'natasha@example.com', password: 'Attacker123' }),
    ).rejects.toThrow(/Password does not match/);
  });

  it('does not link when the provider has not verified the email', async () => {
    await createVerifiedUser('natasha@example.com');
    google.mockResolvedValue(googleIdentity({ emailVerified: false }));

    await expect(signIn('google')).rejects.toThrow(/already exists/);
    expect((await User.findOne({ email: 'natasha@example.com' }))!.socialAccounts).toHaveLength(0);
  });

  it('can hold both Apple and Google on one account', async () => {
    google.mockResolvedValue(googleIdentity({ email: 'natasha@example.com' }));
    apple.mockResolvedValue(appleIdentity({ email: 'natasha@example.com' }));

    await signIn('google');
    await signIn('apple');

    const user = await User.findOne({ email: 'natasha@example.com' });
    expect(user!.socialAccounts!.map((a) => a.provider).sort()).toEqual(['apple', 'google']);
  });
});

describe('rejections', () => {
  it('refuses blocked users', async () => {
    await User.create({
      email: 'natasha@example.com',
      emailVerifiedAt: new Date(),
      status: 'blocked',
      socialAccounts: [{ provider: 'google', providerUserId: 'google-sub-42' }],
    });
    google.mockResolvedValue(googleIdentity());

    await expect(signIn('google')).rejects.toThrow(/blocked/);
    expect(await AuthSession.countDocuments()).toBe(0);
  });

  it('passes through an invalid-token error from verification', async () => {
    apple.mockRejectedValue(new AppError(401, 'Invalid Apple identity token'));
    const res = await request(app)
      .post('/api/v1/auth/social')
      .send({ provider: 'apple', idToken: 'forged' })
      .expect(401);
    expect(res.body.message).toBe('Invalid Apple identity token');
  });
});
