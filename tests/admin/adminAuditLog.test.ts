import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { studio } from '../helpers/admins';
import { createVerifiedUser } from '../helpers/users';
import app from '../../src/app';
import { Admin } from '../../src/app/modules/admin/admin.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { Category } from '../../src/app/modules/category/category.model';
import { Practice } from '../../src/app/modules/practice/practice.model';
import { User } from '../../src/app/modules/user/user.model';
import { activityPhrase } from '../../src/app/modules/adminAuditLog/adminAuditLog.text';

type Call = Awaited<ReturnType<typeof studio>>['call'];
let call: Call;
let adminId: Types.ObjectId;

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
beforeEach(async () => {
  const s = await studio();
  call = s.call;
  adminId = s.admin._id;
  await Admin.updateOne({ _id: adminId }, { name: 'Rasel Chowdhury' });
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

let minute = 0;
// Raw insert so each entry gets its own, increasing createdAt.
const log = (entry: {
  entityType: 'practice' | 'category' | 'user';
  entityId: Types.ObjectId;
  action: string;
  adminId?: Types.ObjectId | null;
  entityName?: string | null;
  changes?: Record<string, unknown>;
}) =>
  AuditLog.collection.insertOne({
    adminId: entry.adminId === undefined ? adminId : entry.adminId,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    entityName: entry.entityName ?? null,
    ...(entry.changes && { changes: entry.changes }),
    createdAt: new Date(Date.UTC(2026, 11, 6, 10, ++minute)),
  });

const meditation = (title: string, extra: Record<string, unknown> = {}) =>
  Practice.create({ type: 'meditation', title, meditation: { categoryId: new Types.ObjectId(), style: 'guided' }, ...extra });

describe('activityPhrase', () => {
  it.each([
    ['created', undefined, 'created'],
    ['published', undefined, 'published'],
    ['unpublished', undefined, 'unpublished'],
    ['audio_uploaded', { fileName: { from: null, to: 'a.mp3' } }, 'uploaded the audio'],
    ['audio_uploaded', { fileName: { from: 'a.mp3', to: 'b.mp3' } }, 'replaced the audio'],
    ['cover_replaced', { coverUrl: { from: null, to: 'k' } }, 'added the cover'],
    ['cover_replaced', { coverUrl: { from: 'old', to: 'k' } }, 'updated the cover'],
    ['icon_replaced', { iconUrl: { from: null, to: 'k' } }, 'added the icon'],
    ['icon_replaced', { iconUrl: { from: 'old', to: 'k' } }, 'updated the icon'],
    ['icon_replaced', { iconUrl: { from: 'old', to: null } }, 'removed the icon'],
    ['description_edited', { description: { from: 'a', to: 'b' } }, 'edited the description'],
    ['edited', { title: { from: 'a', to: 'b' } }, 'renamed it'],
    ['edited', { name: { from: 'a', to: 'b' }, slug: { from: 'a', to: 'b' } }, 'renamed it'],
    ['edited', { title: { from: 'a', to: 'b' }, narratorName: { from: 'x', to: 'y' } }, 'edited the details'],
    ['moved_category', { categoryId: { from: '1', to: '2' }, toCategoryName: 'Calm down' }, 'moved it to Calm down'],
    ['moved_category', { categoryId: { from: '1', to: '2' } }, 'changed the category'],
    ['featured', undefined, 'featured it'],
    ['unfeatured', undefined, 'removed it from Featured'],
    ['recommended', undefined, 'added it to Recommended'],
    ['unrecommended', undefined, 'removed it from Recommended'],
    ['deleted', { deletedAt: { from: null, to: 'x' } }, 'deleted it'],
    ['deleted', { movedCount: 1 }, 'deleted it and moved 1 session'],
    ['deleted', { movedCount: 3 }, 'deleted it and moved 3 sessions'],
    ['user_blocked', undefined, 'blocked'],
    ['user_unblocked', undefined, 'unblocked'],
    ['user_deleted', undefined, 'deleted the account'],
    ['something_new', undefined, 'made a change'],
  ])('%s %j → "%s"', (action, changes, phrase) => {
    expect(activityPhrase(action, changes)).toBe(phrase);
  });
});

describe('GET /admin/audit-logs', () => {
  it('returns allow-listed items, newest first, with actor names and activity text', async () => {
    const live = await meditation('Evening Calm');
    await log({ entityType: 'practice', entityId: live._id, action: 'created', entityName: 'Evening Calm' });
    await log({ entityType: 'practice', entityId: live._id, action: 'published', adminId: null });
    await log({ entityType: 'practice', entityId: live._id, action: 'featured', adminId: new Types.ObjectId() });
    await log({
      entityType: 'practice',
      entityId: live._id,
      action: 'cover_replaced',
      entityName: 'Old title',
      changes: { coverUrl: { from: 'public/covers/a.jpg', to: 'public/covers/b.jpg' } },
    });

    const res = await call('get', '/audit-logs').expect(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 4, totalPage: 1 });
    expect(res.body.data.map((i: { text: string }) => i.text)).toEqual([
      'Rasel updated the cover',
      'Deleted admin featured it',
      'System published',
      'Rasel created',
    ]);
    const [first] = res.body.data;
    expect(Object.keys(first).sort()).toEqual(['action', 'actor', 'createdAt', 'entity', 'id', 'text']);
    expect(first).toMatchObject({
      action: 'cover_replaced',
      actor: { id: String(adminId), name: 'Rasel Chowdhury' },
      // the live title wins over the snapshot
      entity: { type: 'practice', id: live.id, name: 'Evening Calm', deleted: false, practiceType: 'meditation' },
    });
    expect(res.body.data[2].actor).toEqual({ id: null, name: 'System' });
    // raw changes (media keys) never leave the server
    expect(JSON.stringify(res.body)).not.toContain('public/covers');
  });

  it('names deleted practices and categories from the snapshot, older entries, or a generic label', async () => {
    const soft = await meditation('Soft deleted', { deletedAt: new Date() });
    await log({ entityType: 'practice', entityId: soft._id, action: 'deleted' });
    await log({ entityType: 'practice', entityId: new Types.ObjectId(), action: 'published', entityName: 'Gone with snapshot' });
    await log({ entityType: 'practice', entityId: new Types.ObjectId(), action: 'published' });
    const cat = await Category.create({ name: 'Calm down', slug: 'calm-down' });
    await log({ entityType: 'category', entityId: cat._id, action: 'edited', entityName: 'Older name' });
    await log({ entityType: 'category', entityId: new Types.ObjectId(), action: 'deleted', entityName: 'For sleep', changes: { movedCount: 2 } });
    await log({ entityType: 'category', entityId: new Types.ObjectId(), action: 'deleted', changes: { before: { name: 'Legacy name', slug: 'x' } } });
    await log({ entityType: 'category', entityId: new Types.ObjectId(), action: 'icon_replaced' });

    const res = await call('get', '/audit-logs').expect(200);
    const entities = res.body.data.map((i: { entity: unknown }) => i.entity).reverse();
    expect(entities).toEqual([
      { type: 'practice', id: soft.id, name: 'Soft deleted', deleted: true, practiceType: 'meditation' },
      { type: 'practice', id: expect.any(String), name: 'Gone with snapshot', deleted: true, practiceType: null },
      { type: 'practice', id: expect.any(String), name: 'Deleted practice', deleted: true, practiceType: null },
      { type: 'category', id: cat.id, name: 'Calm down', deleted: false, practiceType: null },
      { type: 'category', id: expect.any(String), name: 'For sleep', deleted: true, practiceType: null },
      { type: 'category', id: expect.any(String), name: 'Legacy name', deleted: true, practiceType: null },
      { type: 'category', id: expect.any(String), name: 'Deleted category', deleted: true, practiceType: null },
    ]);
    expect(res.body.data[2].text).toBe('Rasel deleted it and moved 2 sessions');
  });

  it('names users by display name only, never by email (D4)', async () => {
    const user = await createVerifiedUser('natasha@example.com');
    await User.updateOne({ _id: user._id }, { name: 'Natasha' });
    const unnamed = await createVerifiedUser('nameless@example.com');
    await User.updateOne({ _id: unnamed._id }, { $unset: { name: 1 } });

    await log({ entityType: 'user', entityId: user._id, action: 'user_blocked', entityName: 'Natasha' });
    await log({ entityType: 'user', entityId: unnamed._id, action: 'user_blocked' });
    await log({ entityType: 'user', entityId: new Types.ObjectId(), action: 'user_deleted', entityName: 'Jonas' });
    // step-1 entries kept the name in changes
    await log({ entityType: 'user', entityId: new Types.ObjectId(), action: 'user_deleted', changes: { name: 'Legacy' } });
    await log({ entityType: 'user', entityId: new Types.ObjectId(), action: 'user_deleted', changes: { name: null } });

    const res = await call('get', '/audit-logs?entityType=user').expect(200);
    expect(res.body.data.map((i: { entity: { name: string } }) => i.entity.name).reverse()).toEqual([
      'Natasha',
      'Unnamed user',
      'Jonas',
      'Legacy',
      'Deleted user',
    ]);
    expect(res.body.data[0].text).toBe('Rasel deleted the account');
    expect(JSON.stringify(res.body)).not.toMatch(/@example\.com/);
  });

  it('records snapshots through the Studio and reads them back (end to end)', async () => {
    const cat = await Category.create({ name: 'Calm down', slug: 'calm-down' });
    const created = await call('post', '/practices')
      .send({ type: 'breathing', title: 'Box breathing', inhaleSec: 4, exhaleSec: 4, status: 'published' })
      .expect(201);
    const id = created.body.data.practice.id;
    await call('patch', `/practices/${id}`).send({ isRecommended: true }).expect(200);
    await call('delete', `/categories/${cat.id}`).expect(200);

    const res = await call('get', '/audit-logs').expect(200);
    expect(res.body.data.map((i: { text: string; entity: { name: string } }) => [i.entity.name, i.text])).toEqual([
      ['Calm down', 'Rasel deleted it'],
      ['Box breathing', 'Rasel added it to Recommended'],
      ['Box breathing', 'Rasel published'],
      ['Box breathing', 'Rasel created'],
    ]);
    expect(res.body.data[1].entity.practiceType).toBe('breathing');
  });

  it('latest=true returns the newest entry of each listed entity', async () => {
    const a = await meditation('A');
    const b = await meditation('B');
    const c = await meditation('C');
    await log({ entityType: 'practice', entityId: a._id, action: 'created' });
    await log({ entityType: 'practice', entityId: b._id, action: 'created' });
    await log({ entityType: 'practice', entityId: a._id, action: 'published' });
    await log({ entityType: 'practice', entityId: c._id, action: 'created' }); // not asked for
    await log({ entityType: 'practice', entityId: b._id, action: 'cover_replaced', changes: { coverUrl: { from: null, to: 'k' } } });

    const res = await call('get', `/audit-logs?entityType=practice&entityId=${a.id},${b.id},${a.id}&latest=true`).expect(200);
    expect(res.body.data.map((i: { entity: { name: string }; text: string }) => [i.entity.name, i.text])).toEqual([
      ['B', 'Rasel added the cover'],
      ['A', 'Rasel published'],
    ]);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPage: 1 });

    const all = await call('get', `/audit-logs?entityId=${a.id}`).expect(200);
    expect(all.body.data).toHaveLength(2);
  });

  it('paginates, filters by type and caps the limit', async () => {
    const p = await meditation('P');
    for (let i = 0; i < 5; i++) await log({ entityType: 'practice', entityId: p._id, action: 'edited' });
    await log({ entityType: 'category', entityId: new Types.ObjectId(), action: 'created', entityName: 'Cat' });

    const page2 = await call('get', '/audit-logs?entityType=practice&limit=2&page=2').expect(200);
    expect(page2.body.meta).toEqual({ page: 2, limit: 2, total: 5, totalPage: 3 });
    expect(page2.body.data).toHaveLength(2);
    expect(page2.body.data.every((i: { entity: { type: string } }) => i.entity.type === 'practice')).toBe(true);

    await call('get', '/audit-logs?limit=50').expect(200);
    await call('get', '/audit-logs?limit=51').expect(400);
  });

  it.each([
    ['unknown parameter', 'fields=changes'],
    ['operator object', 'entityType[$ne]=user'],
    ['bad entity type', 'entityType=admin'],
    ['bad id', 'entityId=123'],
    ['one bad id in the list', `entityId=${new Types.ObjectId()},nope`],
    ['21 ids', `entityId=${Array.from({ length: 21 }, () => new Types.ObjectId()).join(',')}`],
    ['latest without entityId', 'latest=true'],
    ['latest not a boolean', `entityId=${new Types.ObjectId()}&latest=yes`],
    ['limit 0', 'limit=0'],
    ['page 0', 'page=0'],
    ['repeated parameter', 'entityType=user&entityType=practice'],
  ])('400 on %s', async (_name, query) => {
    await call('get', `/audit-logs?${query}`).expect(400);
  });

  it('needs an admin session (401) and writes nothing', async () => {
    await request(app).get('/api/v1/admin/audit-logs').expect(401);
    await call('get', '/audit-logs').expect(200);
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});
