import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import { ADMIN_PASSWORD, createAdmin, loginAdmin, refreshCookieOf, setCookieHeader } from '../helpers/admins';

jest.mock('../../src/app/utils/geoip', () => ({
  ...jest.requireActual('../../src/app/utils/geoip'),
  cityForIp: jest.fn(() => 'Vilnius'),
}));

import app from '../../src/app';
import config from '../../src/app/config';
import adminAuth from '../../src/app/middleware/adminAuth';
import globalErrorHandler from '../../src/app/middleware/globalErrorhandler';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { Admin } from '../../src/app/modules/admin/admin.model';
import { AdminSession } from '../../src/app/modules/adminSession/adminSession.model';

const HOUR = 60 * 60 * 1000;

// Protected admin routes, independent of the Studio modules.
const probe = express();
probe.get('/owner-only', adminAuth('owner'), (req, res) => {
  res.json({ admin: req.admin });
});
probe.get('/any', adminAuth(), (req, res) => {
  res.json({ admin: req.admin });
});
probe.use(globalErrorHandler);

const login = (body: Record<string, unknown>) => request(app).post('/api/v1/admin/auth/login').send(body);
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('POST /admin/auth/login', () => {
  it('returns an access token and sets the refresh token only as an httpOnly cookie', async () => {
    await createAdmin();
    const res = await login({ email: 'Amanda@Romu.test', password: ADMIN_PASSWORD }).expect(200);

    expect(res.body.data).toEqual({
      accessToken: expect.any(String),
      admin: expect.objectContaining({ name: 'Amanda', email: 'amanda@romu.test', role: 'owner', lastLoginCity: 'Vilnius' }),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/refreshToken/);

    const cookie = setCookieHeader(res);
    expect(cookie).toMatch(/romu_admin_rt=[^;]+; Path=\/api\/v1\/admin\/auth; HttpOnly; SameSite=Lax/);
    expect(cookie).not.toMatch(/Max-Age/); // browser-session cookie without "keep me signed in"
    expect(cookie).not.toMatch(/Secure/); // production only

    const claims = jwt.decode(res.body.data.accessToken) as Record<string, unknown>;
    expect(claims).toMatchObject({ kind: 'admin', role: 'owner', adminId: expect.any(String), sid: expect.any(String) });
  });

  it('records the last sign-in time, IP and city', async () => {
    const admin = await createAdmin();
    await login({ email: 'amanda@romu.test', password: ADMIN_PASSWORD }).expect(200);

    const stored = await Admin.findById(admin._id).lean();
    expect(stored!.lastLoginAt).toBeInstanceOf(Date);
    expect(stored!.lastLoginIp).toMatch(/127\.0\.0\.1|::1/);
    expect(stored!.lastLoginCity).toBe('Vilnius');
  });

  it('keep signed in: 30-day session and a persistent cookie; otherwise 12 hours', async () => {
    await createAdmin();
    await loginAdmin('amanda@romu.test', false);
    const long = await loginAdmin('amanda@romu.test', true);

    expect(setCookieHeader(long.res)).toMatch(/Max-Age=2592000/);

    const short = await AdminSession.findOne({ keepSignedIn: false });
    const kept = await AdminSession.findOne({ keepSignedIn: true });
    expect(short!.expiresAt.getTime() - Date.now()).toBeGreaterThan(11.9 * HOUR);
    expect(short!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(12 * HOUR);
    expect(kept!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * 24 * HOUR);
  });

  it('gives the same 401 for an unknown email and a wrong password', async () => {
    await createAdmin();
    const wrong = await login({ email: 'amanda@romu.test', password: 'nope-nope' }).expect(401);
    const unknown = await login({ email: 'who@romu.test', password: ADMIN_PASSWORD }).expect(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('refuses deactivated admins', async () => {
    await createAdmin('gone@romu.test', { isActive: false });
    await login({ email: 'gone@romu.test', password: ADMIN_PASSWORD }).expect(403);
    expect(await AdminSession.countDocuments()).toBe(0);
  });

  it('does not sign app users in to the Studio', async () => {
    await createVerifiedUser('natasha@example.com');
    await login({ email: 'natasha@example.com', password: PASSWORD }).expect(401);
  });
});

describe('POST /admin/auth/refresh and /logout', () => {
  it('rotates the cookie and returns a new access token', async () => {
    await createAdmin();
    const { cookie } = await loginAdmin();

    const res = await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', cookie).expect(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.admin.email).toBe('amanda@romu.test');
    const next = refreshCookieOf(res)!;
    expect(next).not.toBe(cookie);

    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', next).expect(200);
  });

  it('a reused refresh cookie (after the grace window) signs the admin out everywhere', async () => {
    await createAdmin();
    const { cookie } = await loginAdmin();
    const other = await loginAdmin();

    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', cookie).expect(200);
    await AdminSession.updateMany({}, { lastUsedAt: new Date(Date.now() - 60_000) });

    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', cookie).expect(401);
    expect(await AdminSession.countDocuments({ revokedAt: null })).toBe(0);
    await request(probe).get('/any').set(bearer(other.accessToken)).expect(401);
  });

  it('401 and a cleared cookie without a valid refresh cookie', async () => {
    const res = await request(app).post('/api/v1/admin/auth/refresh').expect(401);
    expect(setCookieHeader(res)).toMatch(/romu_admin_rt=;/);
    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', 'romu_admin_rt=forged').expect(401);
  });

  it('logout revokes the session, clears the cookie and kills the access token', async () => {
    await createAdmin();
    const { cookie, accessToken } = await loginAdmin();
    await request(probe).get('/any').set(bearer(accessToken)).expect(200);

    const res = await request(app).post('/api/v1/admin/auth/logout').set('Cookie', cookie).expect(200);
    expect(setCookieHeader(res)).toMatch(/romu_admin_rt=;.*Expires=Thu, 01 Jan 1970/);

    await request(probe).get('/any').set(bearer(accessToken)).expect(401);
    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', cookie).expect(401);
  });
});

describe('adminAuth() vs app auth()', () => {
  it('rejects app access tokens on admin routes', async () => {
    await createVerifiedUser('natasha@example.com');
    const { accessToken } = await authServices.login({ email: 'natasha@example.com', password: PASSWORD });
    await request(probe).get('/any').set(bearer(accessToken)).expect(401);
  });

  it('rejects admin access tokens on app routes', async () => {
    await createAdmin();
    const { accessToken } = await loginAdmin();
    const res = await request(app).get('/api/v1/app/profile').set(bearer(accessToken));
    expect([401, 403]).toContain(res.status);
  });

  it('rejects admin-shaped tokens signed with the app secret, and admin-secret tokens without kind', async () => {
    const admin = await createAdmin();
    const { res } = await loginAdmin();
    const { sid } = jwt.decode(res.body.data.accessToken) as { sid: string };
    const claims = { adminId: admin._id.toString(), role: 'owner', sid };

    const wrongSecret = jwt.sign({ ...claims, kind: 'admin' }, config.jwt_access_secret!);
    const noKind = jwt.sign(claims, config.jwt_admin_access_secret!);
    await request(probe).get('/any').set(bearer(wrongSecret)).expect(401);
    await request(probe).get('/any').set(bearer(noKind)).expect(401);
  });

  it('app auth refuses kind:admin tokens even when signed with the app secret', async () => {
    const user = await createVerifiedUser('natasha@example.com');
    const { accessToken } = await authServices.login({ email: 'natasha@example.com', password: PASSWORD });
    const { sid } = jwt.decode(accessToken) as { sid: string };
    const token = jwt.sign(
      { kind: 'admin', userId: user._id.toString(), role: 'user', sid },
      config.jwt_access_secret!,
    );
    await request(app).get('/api/v1/app/profile').set(bearer(token)).expect(401);
  });

  it('checks isActive and the role on every request', async () => {
    const editor = await createAdmin('ed@romu.test', { role: 'editor' });
    const { accessToken } = await loginAdmin('ed@romu.test');

    const ok = await request(probe).get('/any').set(bearer(accessToken)).expect(200);
    expect(ok.body.admin).toEqual({ adminId: editor._id.toString(), role: 'editor', sid: expect.any(String) });
    await request(probe).get('/owner-only').set(bearer(accessToken)).expect(403);

    await Admin.updateOne({ _id: editor._id }, { isActive: false });
    await request(probe).get('/any').set(bearer(accessToken)).expect(401);
  });

  it('401 without a token', async () => {
    await request(probe).get('/any').expect(401);
  });
});

describe('CORS', () => {
  const original = config.cors_origins;
  afterEach(() => {
    config.cors_origins = original;
  });

  it('allows credentialed requests only from CORS_ORIGINS', async () => {
    config.cors_origins = ['https://studio.romu.app'];

    const ok = await request(app).options('/api/v1/admin/auth/login').set('Origin', 'https://studio.romu.app');
    expect(ok.headers['access-control-allow-origin']).toBe('https://studio.romu.app');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');

    const evil = await request(app).options('/api/v1/admin/auth/login').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });
});
