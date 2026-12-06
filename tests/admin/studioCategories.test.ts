import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { studio } from '../helpers/admins';
import app from '../../src/app';
import config from '../../src/app/config';
import { Category } from '../../src/app/modules/category/category.model';
import { Practice } from '../../src/app/modules/practice/practice.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { slugify } from '../../src/app/modules/studioCategory/studioCategory.service';

type Call = Awaited<ReturnType<typeof studio>>['call'];
let call: Call;

const fileOf = (key: string) => path.join(config.storage.uploadDir, key);

const createCategory = async (name: string, extra: Record<string, unknown> = {}) =>
  (await call('post', '/categories').send({ name, ...extra }).expect(201)).body.data;

const practiceIn = (categoryId: string, extra: Record<string, unknown> = {}) =>
  Practice.create({
    type: 'meditation',
    title: `In ${categoryId.slice(-4)} ${Math.random().toString(36).slice(2, 6)}`,
    meditation: { categoryId, style: 'guided' },
    ...extra,
  });

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
beforeEach(async () => {
  call = (await studio()).call;
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('slugs', () => {
  it('come from the name and stay unique', async () => {
    expect(slugify('For sleep')).toBe('for-sleep');
    expect(slugify('Ramybė  & miegas!')).toBe('ramybe-miegas');
    expect(slugify('???')).toBe('category');

    const a = await createCategory('For sleep');
    const b = await createCategory('For  Sleep');
    const c = await createCategory('for-sleep');
    expect([a.slug, b.slug, c.slug]).toEqual(['for-sleep', 'for-sleep-2', 'for-sleep-3']);
  });

  it('renaming regenerates the slug; other edits keep it', async () => {
    const cat = await createCategory('For sleep', { description: 'For evenings' });
    await createCategory('Evenings');

    const renamed = await call('patch', `/categories/${cat.id}`).send({ name: 'Evenings' }).expect(200);
    expect(renamed.body.data).toMatchObject({ name: 'Evenings', slug: 'evenings-2' });

    const described = await call('patch', `/categories/${cat.id}`).send({ description: 'Winding down' }).expect(200);
    expect(described.body.data.slug).toBe('evenings-2');

    const logs = await AuditLog.find({ entityId: cat.id }).sort({ createdAt: 1, _id: 1 }).lean();
    expect(logs.map((l) => l.action)).toEqual(['created', 'edited', 'description_edited']);
    expect(logs[1].changes).toMatchObject({ name: { from: 'For sleep', to: 'Evenings' }, slug: { from: 'for-sleep', to: 'evenings-2' } });
  });
});

describe('list and edit', () => {
  it('lists in Library order with published / draft session counts (live practices only)', async () => {
    const calm = await createCategory('Calm down', { description: 'For anxiety, tension and strong emotions', color: '#E3EEEA' });
    const over = await createCategory('Overthinking');
    await practiceIn(calm.id, { status: 'published' });
    await practiceIn(calm.id, { status: 'published' });
    await practiceIn(over.id, { status: 'published' });
    await practiceIn(over.id);
    await practiceIn(over.id, { deletedAt: new Date() }); // not counted

    const res = await call('get', '/categories').expect(200);
    expect(res.body.data.map((c: { name: string }) => c.name)).toEqual(['Calm down', 'Overthinking']);
    expect(res.body.data[0]).toMatchObject({
      slug: 'calm-down',
      color: '#E3EEEA',
      sortOrder: 0,
      sessions: { published: 2, draft: 0, total: 2 },
    });
    expect(res.body.data[1]).toMatchObject({ sortOrder: 1, sessions: { published: 1, draft: 1, total: 2 } });
  });

  it('validates the name, description and colour', async () => {
    await call('post', '/categories').send({ name: 'x'.repeat(21) }).expect(400);
    await call('post', '/categories').send({ name: 'Ok', description: 'x'.repeat(61) }).expect(400);
    await call('post', '/categories').send({ name: 'Ok', color: 'green' }).expect(400);
    await call('post', '/categories').send({ description: 'no name' }).expect(400);
  });

  it('icon: sanitized SVG replaces the old file; Remove clears it', async () => {
    const cat = await createCategory('For sleep');
    const svg = '<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg"><script>x()</script><path d="M0 0"/></svg>';

    const first = await call('put', `/categories/${cat.id}/icon`).attach('icon', Buffer.from(svg), 'moon-icon.svg').expect(200);
    expect(first.body.data.iconUrl).toMatch(/\/media\/public\/categories\/[0-9a-f-]+\.svg$/);
    expect(first.body.data.icon).toMatchObject({ fileName: 'moon-icon.svg', width: 96, height: 96, format: 'svg', sizeBytes: expect.any(Number) });
    const firstKey = (await Category.findById(cat.id))!.iconUrl;
    expect(fs.readFileSync(fileOf(firstKey), 'utf8')).not.toContain('script');

    const png = await sharp({ create: { width: 128, height: 128, channels: 4, background: '#0000' } }).png().toBuffer();
    await call('put', `/categories/${cat.id}/icon`).attach('icon', png, 'moon.png').expect(200);
    const secondKey = (await Category.findById(cat.id))!.iconUrl;
    expect(fs.existsSync(fileOf(firstKey))).toBe(false);

    const listed = await call('get', `/categories/${cat.id}`).expect(200);
    expect(listed.body.data.icon).toMatchObject({ fileName: 'moon.png', width: 128, height: 128, format: 'png' });

    const removed = await call('delete', `/categories/${cat.id}/icon`).expect(200);
    expect(removed.body.data.iconUrl).toBeNull();
    expect(removed.body.data.icon).toBeNull();
    expect((await Category.findById(cat.id))!.toObject()).toMatchObject({ iconFileName: null, iconSizeBytes: null, iconWidth: null, iconHeight: null });
    expect(fs.existsSync(fileOf(secondKey))).toBe(false);

    await call('put', `/categories/${cat.id}/icon`).attach('icon', Buffer.from('<svg viewBox="0 0 96 48"></svg>'), 'wide.svg').expect(400);
  });
});

describe('delete', () => {
  it('is refused while practices (even soft-deleted ones) use the category', async () => {
    const cat = await createCategory('For sleep');
    await practiceIn(cat.id, { deletedAt: new Date() });

    const res = await call('delete', `/categories/${cat.id}`).expect(409);
    expect(res.body.message).toMatch(/Move them to another category first/);
    expect(await Category.exists({ _id: cat.id })).toBeTruthy();
  });

  it('deletes an empty category with an audit entry', async () => {
    const cat = await createCategory('Empty');
    await call('delete', `/categories/${cat.id}`).expect(200);
    expect(await Category.exists({ _id: cat.id })).toBeNull();
    expect((await AuditLog.find({ entityId: cat.id }).sort({ createdAt: 1, _id: 1 }).lean()).map((l) => l.action)).toEqual(['created', 'deleted']);
    await call('delete', `/categories/${cat.id}`).expect(404);
  });
});

describe('POST /admin/categories/:id/move-and-delete', () => {
  it('moves every session to the target, deletes the category and audits both', async () => {
    const sleep = await createCategory('For sleep');
    const calm = await createCategory('Calm down');
    const a = await practiceIn(sleep.id, { status: 'published' });
    const b = await practiceIn(sleep.id);
    const gone = await practiceIn(sleep.id, { deletedAt: new Date() });

    const res = await call('post', `/categories/${sleep.id}/move-and-delete`).send({ targetCategoryId: calm.id }).expect(200);
    expect(res.body.data).toMatchObject({ movedCount: 3, target: { id: calm.id, sessions: { published: 1, draft: 1, total: 2 } } });

    expect(await Category.exists({ _id: sleep.id })).toBeNull();
    for (const p of [a, b, gone]) {
      expect(String((await Practice.findById(p._id))!.meditation!.categoryId)).toBe(calm.id);
    }

    const moved = await AuditLog.find({ action: 'moved_category' }).lean();
    expect(moved.map((l) => String(l.entityId)).sort()).toEqual([a.id, b.id, gone.id].sort());
    expect(moved[0].changes).toMatchObject({ categoryId: { from: sleep.id, to: calm.id }, toCategoryName: 'Calm down' });
    const deleted = await AuditLog.findOne({ entityId: sleep.id, action: 'deleted' }).lean();
    expect(deleted!.changes).toMatchObject({ movedSessionsTo: calm.id, movedCount: 3 });
    // D4 snapshots: the category's name, each moved practice's title
    expect(deleted!.entityName).toBe('For sleep');
    const titles = new Map([a, b, gone].map((p) => [p.id, p.title]));
    expect(moved.every((l) => l.entityName === titles.get(String(l.entityId)))).toBe(true);
  });

  it('needs a different, existing target and changes nothing otherwise', async () => {
    const sleep = await createCategory('For sleep');
    const p = await practiceIn(sleep.id);

    await call('post', `/categories/${sleep.id}/move-and-delete`).send({ targetCategoryId: sleep.id }).expect(400);
    await call('post', `/categories/${sleep.id}/move-and-delete`).send({ targetCategoryId: '64b7f0000000000000000000' }).expect(400);
    await call('post', `/categories/${sleep.id}/move-and-delete`).send({}).expect(400);

    expect(await Category.exists({ _id: sleep.id })).toBeTruthy();
    expect(String((await Practice.findById(p._id))!.meditation!.categoryId)).toBe(sleep.id);
    expect(await AuditLog.countDocuments({ action: { $in: ['moved_category', 'deleted'] } })).toBe(0);
  });
});

it('needs an admin', async () => {
  await request(app).get('/api/v1/admin/categories').expect(401);
});
