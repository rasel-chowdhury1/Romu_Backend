import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { userService } from '../../src/app/modules/user/user.service';
import { AuthSession } from '../../src/app/modules/authSession/authSession.model';
import { UserDevice } from '../../src/app/modules/userDevice/userDevice.model';
import { User } from '../../src/app/modules/user/user.model';
import { createToken } from '../../src/app/utils/tokenManage';

const email = 'natasha@example.com';
const iphone = { platform: 'ios' as const, model: 'iPhone', osVersion: '19.2', appVersion: '1.0.0' };
const DAY = 24 * 60 * 60 * 1000;

const login = (extra: Record<string, unknown> = {}) =>
  authServices.login({ email, password: PASSWORD, ...extra });

const myProfile = (accessToken: string) =>
  request(app).get('/api/v1/users/my-profile').set('Authorization', `Bearer ${accessToken}`);

// Make the last rotation look older than the reuse grace window.
const ageRotations = () =>
  AuthSession.updateMany({}, { lastUsedAt: new Date(Date.now() - 60_000) });

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
beforeEach(() => createVerifiedUser(email));
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('login', () => {
  it('creates a session with a hashed refresh token, the device, and updates timezone/lastActiveAt', async () => {
    const result = await login({ device: { ...iphone, pushToken: 'apns-1' }, timezone: 'Europe/Vilnius' });

    const session = await AuthSession.findOne();
    expect(session!.refreshTokenHash).not.toBe(result.refreshToken);
    expect(session!.deviceId!.toString()).toBe(result.deviceId);

    const device = await UserDevice.findById(result.deviceId);
    expect(device).toMatchObject({ platform: 'ios', osVersion: '19.2', pushToken: 'apns-1' });

    const user = await User.findOne({ email });
    expect(user!.timezone).toBe('Europe/Vilnius');
    expect(user!.lastActiveAt).toBeInstanceOf(Date);

    await myProfile(result.accessToken).expect(200);
  });

  it('reuses the same device row when the app sends its deviceId back', async () => {
    const first = await login({ device: iphone });
    const second = await login({ device: { ...iphone, deviceId: first.deviceId, appVersion: '1.1.0' } });

    expect(second.deviceId).toBe(first.deviceId);
    expect(await UserDevice.countDocuments()).toBe(1);
    expect((await UserDevice.findById(first.deviceId))!.appVersion).toBe('1.1.0');
  });

  it('moves a push token to the account that just signed in on that phone', async () => {
    await login({ device: { ...iphone, pushToken: 'shared-token' } });
    await createVerifiedUser('other@example.com');
    await authServices.login({
      email: 'other@example.com',
      password: PASSWORD,
      device: { ...iphone, pushToken: 'shared-token' },
    });

    expect(await UserDevice.countDocuments({ pushToken: 'shared-token' })).toBe(1);
    const owner = await User.findOne({ email: 'other@example.com' });
    expect(await UserDevice.exists({ pushToken: 'shared-token', userId: owner!._id })).toBeTruthy();
  });

  it('uses a 30-day refresh expiry, or 90 days with rememberMe', async () => {
    await login();
    await login({ rememberMe: true });
    const [normal, remembered] = await AuthSession.find().sort({ createdAt: 1 });

    const days = (d: Date) => Math.round((d.getTime() - Date.now()) / DAY);
    expect(days(normal.expiresAt)).toBe(30);
    expect(days(remembered.expiresAt)).toBe(90);
  });

  it('rejects an access token without a session id (pre-session tokens)', async () => {
    const user = await User.findOne({ email });
    const legacy = createToken({
      payload: { userId: user!._id.toString(), role: 'user', email },
      access_secret: process.env.JWT_ACCESS_SECRET!,
      expity_time: '15m',
    });
    await myProfile(legacy).expect(401);
  });
});

describe('refresh rotation', () => {
  it('issues a new pair and keeps the session id', async () => {
    const first = await login();
    const sessionId = (await AuthSession.findOne())!._id;

    const next = await authServices.refreshToken({ refreshToken: first.refreshToken });

    expect(next.refreshToken).not.toBe(first.refreshToken);
    expect(await AuthSession.countDocuments()).toBe(1);
    expect((await AuthSession.findOne())!._id).toEqual(sessionId);
    await myProfile(next.accessToken).expect(200);
    // The earlier access token still belongs to a live session.
    await myProfile(first.accessToken).expect(200);
  });

  it('works over HTTP at POST /auth/refresh', async () => {
    const { refreshToken } = await login();
    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken }).expect(200);
    expect(res.body.data).toHaveProperty('accessToken');
    expect(res.body.data.refreshToken).not.toBe(refreshToken);
  });

  it('treats reuse of a rotated-out token as theft and revokes every session of the user', async () => {
    const phone = await login();
    const tablet = await login();
    await authServices.refreshToken({ refreshToken: phone.refreshToken });
    await ageRotations();

    await expect(authServices.refreshToken({ refreshToken: phone.refreshToken })).rejects.toThrow(
      /already been used/,
    );

    expect(await AuthSession.countDocuments({ revokedAt: null })).toBe(0);
    await myProfile(tablet.accessToken).expect(401);
    await expect(authServices.refreshToken({ refreshToken: tablet.refreshToken })).rejects.toThrow(
      /Session expired/,
    );
  });

  it('does not revoke anything for a reuse inside the grace window (parallel refresh)', async () => {
    const { refreshToken } = await login();
    const next = await authServices.refreshToken({ refreshToken });

    await expect(authServices.refreshToken({ refreshToken })).rejects.toThrow(/already been used/);

    expect(await AuthSession.countDocuments({ revokedAt: null })).toBe(1);
    await expect(
      authServices.refreshToken({ refreshToken: next.refreshToken }),
    ).resolves.toHaveProperty('accessToken');
  });

  it('rejects an unknown refresh token', async () => {
    await expect(authServices.refreshToken({ refreshToken: 'not-a-token' })).rejects.toThrow(
      /Invalid refresh token/,
    );
  });

  it('updates timezone and lastActiveAt on refresh', async () => {
    const { refreshToken } = await login();
    await User.updateOne({ email }, { lastActiveAt: new Date(0) });

    await authServices.refreshToken({ refreshToken, timezone: 'America/New_York' });

    const user = await User.findOne({ email });
    expect(user!.timezone).toBe('America/New_York');
    expect(user!.lastActiveAt!.getTime()).toBeGreaterThan(0);
  });
});

describe('logout', () => {
  it('revokes the current session: access token, refresh token and push token stop working', async () => {
    const result = await login({ device: { ...iphone, pushToken: 'apns-logout' } });
    const other = await login();

    await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${result.accessToken}`)
      .expect(200);

    await myProfile(result.accessToken).expect(401);
    await expect(authServices.refreshToken({ refreshToken: result.refreshToken })).rejects.toThrow(
      /Session expired/,
    );
    expect((await UserDevice.findById(result.deviceId))!.pushToken).toBeNull();

    // Other sessions are untouched.
    await myProfile(other.accessToken).expect(200);
  });
});

describe('change password (PATCH /app/profile/password)', () => {
  it('keeps the current session with a fresh token pair and revokes all others', async () => {
    const current = await login();
    const other = await login();

    const res = await request(app)
      .patch('/api/v1/app/profile/password')
      .set('Authorization', `Bearer ${current.accessToken}`)
      .send({ oldPassword: PASSWORD, newPassword: 'Brandnew123' })
      .expect(200);
    const fresh = res.body.data;

    // Same session: the new access token works, and so does the old one until it expires.
    await myProfile(fresh.accessToken).expect(200);
    await myProfile(current.accessToken).expect(200);
    // The new refresh token works; the old one was rotated out.
    await expect(authServices.refreshToken({ refreshToken: fresh.refreshToken })).resolves.toHaveProperty('accessToken');
    await expect(authServices.refreshToken({ refreshToken: current.refreshToken })).rejects.toThrow(/already been used/);

    await myProfile(other.accessToken).expect(401);
    await expect(authServices.refreshToken({ refreshToken: other.refreshToken })).rejects.toThrow(
      /Session expired/,
    );
    await expect(login()).rejects.toThrow(/Password does not match/);
  });

  it('the old /auth/change-password route is gone', async () => {
    const { accessToken } = await login();
    await request(app)
      .patch('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ oldPassword: PASSWORD, newPassword: 'Brandnew123' })
      .expect(404);
  });

  it('enforces the SPEC password rule', async () => {
    const { accessToken } = await login();
    const res = await request(app)
      .patch('/api/v1/app/profile/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ oldPassword: PASSWORD, newPassword: 'alllowercase1' })
      .expect(400);
    expect(res.body.message).toMatch(/Validation/);
  });
});

describe('blocked user', () => {
  it('is signed out everywhere, cannot refresh, and cannot log in again', async () => {
    const { accessToken, refreshToken } = await login();
    const user = await User.findOne({ email });

    await userService.updateUserStatus(user!._id.toString(), 'blocked');

    await myProfile(accessToken).expect(401);
    await expect(authServices.refreshToken({ refreshToken })).rejects.toThrow(/Session expired/);
    await expect(login()).rejects.toThrow(/User not found/);
    expect((await User.findById(user!._id))!.blockedAt).toBeInstanceOf(Date);
  });

  it('gets the same login response as an unknown email (no account enumeration)', async () => {
    const user = await User.findOne({ email });
    await userService.updateUserStatus(user!._id.toString(), 'blocked');

    const blocked = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(400);
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: PASSWORD })
      .expect(400);

    expect(blocked.body.message).toBe('User not found. Please contact support.');
    expect(unknown.body).toEqual(blocked.body);
  });

  it('gets 403 on refresh if a session somehow survived the block', async () => {
    const { refreshToken } = await login();
    await User.updateOne({ email }, { status: 'blocked' }); // no session revocation

    await expect(authServices.refreshToken({ refreshToken })).rejects.toThrow(/blocked/);
  });
});
