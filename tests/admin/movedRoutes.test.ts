import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import { studio } from '../helpers/admins';
import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { User } from '../../src/app/modules/user/user.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { AuthSession } from '../../src/app/modules/authSession/authSession.model';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const appToken = async (email = 'natasha@example.com') => {
  await createVerifiedUser(email);
  return (await authServices.login({ email, password: PASSWORD })).accessToken;
};

describe('admin users (/admin/users)', () => {
  it('lists app users for an admin only', async () => {
    const userToken = await appToken();
    await createVerifiedUser('jonas@example.com');
    const { call } = await studio();

    const res = await call('get', '/users').expect(200);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.data.map((u: { email: string }) => u.email).sort()).toEqual(['jonas@example.com', 'natasha@example.com']);
    expect(JSON.stringify(res.body)).not.toMatch(/password/);

    await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${userToken}`).expect(401);
  });

  it('blocks (signing the user out) and unblocks, with an audit entry each time', async () => {
    const userToken = await appToken();
    const user = await User.findOne({ email: 'natasha@example.com' });
    const { admin, call } = await studio();

    const blocked = await call('patch', `/users/${user!._id}/status`).send({ status: 'blocked' }).expect(200);
    expect(blocked.body.data).toMatchObject({ status: 'blocked', blockedAt: expect.any(String) });
    expect(await AuthSession.countDocuments({ userId: user!._id, revokedAt: null })).toBe(0);
    await request(app).get('/api/v1/app/profile').set('Authorization', `Bearer ${userToken}`).expect(401);

    // Same status again: no-op, no second entry.
    await call('patch', `/users/${user!._id}/status`).send({ status: 'blocked' }).expect(200);
    await call('patch', `/users/${user!._id}/status`).send({ status: 'active' }).expect(200);

    const logs = await AuditLog.find().sort({ createdAt: 1, _id: 1 }).lean();
    expect(logs.map((l) => [l.action, l.entityType, String(l.entityId), String(l.adminId)])).toEqual([
      ['user_blocked', 'user', String(user!._id), String(admin._id)],
      ['user_unblocked', 'user', String(user!._id), String(admin._id)],
    ]);
    // D4: display-name snapshot, never the email
    expect(logs[0].changes).toEqual({ status: { from: 'active', to: 'blocked' } });
    expect(logs.map((l) => l.entityName)).toEqual(['Natasha', 'Natasha']);
    expect(JSON.stringify(logs)).not.toContain('natasha@example.com');
  });

  it('validates the id and status, 404 for unknown users', async () => {
    const { call } = await studio();
    await call('patch', '/users/not-an-id/status').send({ status: 'blocked' }).expect(400);
    await call('patch', '/users/64b7f0000000000000000000/status').send({ status: 'deleted' }).expect(400);
    await call('patch', '/users/64b7f0000000000000000000/status').send({ status: 'blocked' }).expect(404);
  });
});

describe('admin legal (/admin/legal/:type)', () => {
  it('saves a document per language, live at /app/legal', async () => {
    const { call } = await studio();

    await call('put', '/legal/terms').send({ content: 'Terms (EN)' }).expect(200);
    const lt = await call('put', '/legal/terms').send({ content: 'Sąlygos (LT)', language: 'lt' }).expect(200);
    expect(lt.body.data).toMatchObject({ type: 'terms', language: 'lt', content: 'Sąlygos (LT)' });

    const editorLt = await call('get', '/legal/terms?lang=lt').expect(200);
    expect(editorLt.body.data.content).toBe('Sąlygos (LT)');
    const editorPrivacy = await call('get', '/legal/privacy?lang=lt').expect(200);
    expect(editorPrivacy.body.data).toMatchObject({ language: 'lt', content: null }); // no fallback in the editor

    const live = await request(app).get('/api/v1/app/legal/terms?lang=lt').expect(200);
    expect(live.body.data.content).toBe('Sąlygos (LT)');

    await call('put', '/legal/cookies').send({ content: 'x' }).expect(400);
    await call('put', '/legal/terms').send({ content: '   ' }).expect(400);
  });

  it('needs an admin token', async () => {
    const userToken = await appToken();
    await request(app)
      .put('/api/v1/admin/legal/terms')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ content: 'x' })
      .expect(401);
  });
});

describe('old admin routes are gone', () => {
  it('404 for /users/all, /users/update-status/:id and /settings', async () => {
    const userToken = await appToken();
    const auth = { Authorization: `Bearer ${userToken}` };
    const user = await User.findOne({ email: 'natasha@example.com' });

    await request(app).get('/api/v1/users/all').set(auth).expect(404);
    await request(app).patch(`/api/v1/users/update-status/${user!._id}`).set(auth).send({ status: 'blocked' }).expect(404);
    await request(app).put('/api/v1/settings').set(auth).send({ key: 'privacyPolicy', content: 'x' }).expect(404);
    // The legacy public reads are gone too: /app/legal/:type and /legal/:type replace them.
    for (const path of ['privacy', 'termAndConditions', 'cookiesPolicy', 'privacyPolicy']) {
      await request(app).get(`/api/v1/settings/${path}`).expect(404);
    }
  });
});
