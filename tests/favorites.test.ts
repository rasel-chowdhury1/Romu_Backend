import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db';
import { syncAllIndexes } from './helpers/models';
import { createVerifiedUser, PASSWORD } from './helpers/users';
import app from '../src/app';
import { authServices } from '../src/app/modules/auth/auth.service';
import { Favorite } from '../src/app/modules/favorite/favorite.model';
import { Practice } from '../src/app/modules/practice/practice.model';
import { Category } from '../src/app/modules/category/category.model';

let token: string;
const ids: Record<string, string> = {};
const call = (method: 'get' | 'put' | 'delete', path: string) =>
  request(app)[method](`/api/v1/app/favorites${path}`).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});

beforeEach(async () => {
  await createVerifiedUser('natasha@example.com');
  token = (await authServices.login({ email: 'natasha@example.com', password: PASSWORD })).accessToken;

  const category = await Category.create({ slug: 'calm-down', name: 'Calm down' });
  const meditation = (title: string, extra = {}) =>
    Practice.create({
      type: 'meditation', title, status: 'published',
      meditation: { categoryId: category._id, style: 'guided', durationSeconds: 300 }, ...extra,
    });
  const breathing = (title: string, extra = {}) =>
    Practice.create({
      type: 'breathing', title, status: 'published',
      breathing: { inhaleSec: 4, exhaleSec: 6 }, ...extra,
    });

  ids.m1 = (await meditation('First meditation'))._id.toString();
  ids.m2 = (await meditation('Second meditation'))._id.toString();
  ids.b1 = (await breathing('Box breathing'))._id.toString();
  ids.draft = (await meditation('Draft one', { status: 'draft' }))._id.toString();
});

afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('PUT / DELETE /app/favorites/:practiceId', () => {
  it('is idempotent both ways', async () => {
    await call('put', `/${ids.m1}`).expect(200);
    await call('put', `/${ids.m1}`).expect(200);
    expect(await Favorite.countDocuments()).toBe(1);

    await call('delete', `/${ids.m1}`).expect(200);
    await call('delete', `/${ids.m1}`).expect(200);
    expect(await Favorite.countDocuments()).toBe(0);
  });

  it('only saves published practices', async () => {
    await call('put', `/${ids.draft}`).expect(404);
    await call('put', `/${new Types.ObjectId()}`).expect(404);
    await call('put', '/not-an-id').expect(400);
  });
});

describe('GET /app/favorites', () => {
  it('lists newest saved first with counts per type, filterable by type', async () => {
    await call('put', `/${ids.m1}`);
    await call('put', `/${ids.b1}`);
    await call('put', `/${ids.m2}`);

    const all = await call('get', '').expect(200);
    expect(all.body.data.counts).toEqual({ all: 3, meditation: 2, breathing: 1 });
    expect(all.body.data.practices.map((p: { title: string }) => p.title)).toEqual([
      'Second meditation', 'Box breathing', 'First meditation',
    ]);

    const breathing = await call('get', '?type=breathing').expect(200);
    expect(breathing.body.data.practices.map((p: { title: string }) => p.title)).toEqual(['Box breathing']);
    expect(breathing.body.data.counts).toEqual({ all: 3, meditation: 2, breathing: 1 });

    await call('get', '?type=podcast').expect(400);
  });

  it('hides and does not count practices that were unpublished or deleted', async () => {
    await call('put', `/${ids.m1}`);
    await call('put', `/${ids.m2}`);
    await call('put', `/${ids.b1}`);
    await Practice.updateOne({ _id: ids.m2 }, { status: 'draft' });
    await Practice.updateOne({ _id: ids.b1 }, { deletedAt: new Date() });

    const res = await call('get', '').expect(200);
    expect(res.body.data.counts).toEqual({ all: 1, meditation: 1, breathing: 0 });
    expect(res.body.data.practices.map((p: { title: string }) => p.title)).toEqual(['First meditation']);
  });

  it('only shows the current user’s favorites', async () => {
    await Favorite.create({ userId: new Types.ObjectId(), practiceId: ids.m1 });
    const res = await call('get', '').expect(200);
    expect(res.body.data.counts.all).toBe(0);
  });
});
