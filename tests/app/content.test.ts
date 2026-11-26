import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import app from '../../src/app';
import config from '../../src/app/config';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { User } from '../../src/app/modules/user/user.model';
import { Category } from '../../src/app/modules/category/category.model';
import { Practice } from '../../src/app/modules/practice/practice.model';
import { Favorite } from '../../src/app/modules/favorite/favorite.model';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const CARD_KEYS = [
  'category', 'durationSeconds', 'id', 'imageUrl', 'narratorName', 'pattern', 'subtitle', 'title', 'type',
].sort();

let token: string;
let userId: Types.ObjectId;
const ids: Record<string, string> = {};

const get = (path: string) =>
  request(app).get(`/api/v1/app${path}`).set('Authorization', `Bearer ${token}`);

const titles = (cards: { title: string }[]) => cards.map((c) => c.title);

const meditation = (
  title: string,
  categoryId: Types.ObjectId,
  durationSeconds: number,
  extra: Record<string, unknown> = {},
) =>
  Practice.create({
    type: 'meditation',
    title,
    status: 'published',
    meditation: {
      categoryId,
      durationSeconds,
      style: 'guided',
      narratorName: 'Elena Rostova',
      audioUrl: `/audio/${title}.m4a`,
      audioCodec: 'AAC',
    },
    ...extra,
  });

const breathing = (title: string, pattern: number[], extra: Record<string, unknown> = {}) =>
  Practice.create({
    type: 'breathing',
    title,
    status: 'published',
    publishedAt: daysAgo(5),
    breathing: {
      subtitle: `${title} subtitle`,
      inhaleSec: pattern[0],
      holdInSec: pattern[1],
      exhaleSec: pattern[2],
      holdOutSec: pattern[3],
    },
    ...extra,
  });

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();

  const user = await createVerifiedUser('natasha@example.com');
  userId = user._id;
  // An 8-day streak that is still alive (last practised today, UTC user).
  await User.updateOne(
    { _id: userId },
    {
      name: 'Natasha Kazlauskaitė',
      'stats.currentStreak': 8,
      'stats.lastPracticeDate': new Date().toISOString().slice(0, 10),
    },
  );
  token = (await authServices.login({ email: 'natasha@example.com', password: PASSWORD })).accessToken;

  const [calm, sleep, empty, deletedOnly] = await Category.create([
    { slug: 'calm-down', name: 'Calm down', sortOrder: 1, color: '#DCE9E4' },
    { slug: 'for-sleep', name: 'For sleep', sortOrder: 2 },
    { slug: 'for-mornings', name: 'For mornings', sortOrder: 3 },
    { slug: 'overthinking', name: 'Overthinking', sortOrder: 4 },
  ]);

  const docs = {
    shortCalm: await meditation('Short calm', calm._id, 300, { publishedAt: daysAgo(3), isRecommended: true, playCount: 50 }),
    longCalm: await meditation('Long calm', calm._id, 900, { publishedAt: daysAgo(2), playCount: 10 }),
    // Exactly 10 min counts as "10 min +".
    newestCalm: await meditation('Newest calm', calm._id, 600, { publishedAt: daysAgo(1), playCount: 5 }),
    draftCalm: await meditation('Draft calm', calm._id, 300, { status: 'draft', playCount: 500 }),
    deletedCalm: await meditation('Deleted calm', calm._id, 300, {
      publishedAt: daysAgo(1), deletedAt: new Date(), isRecommended: true, playCount: 999,
    }),
    sleepOne: await meditation('Sleep one', sleep._id, 1200, { publishedAt: daysAgo(4), isFeatured: true, playCount: 100 }),
    emptyDraft: await meditation('Morning draft', empty._id, 300, { status: 'draft' }),
    deletedOnly: await meditation('Overthinking gone', deletedOnly._id, 300, { publishedAt: daysAgo(1), deletedAt: new Date() }),
    calmBreath: await breathing('Calm down — long exhale', [4, 2, 6, 0]),
    boxBreath: await breathing('Focus — box breathing', [4, 4, 4, 4], { isRecommended: true }),
    draftBreath: await breathing('Sleep — 4-7-8', [4, 7, 8, 0], { status: 'draft' }),
    deletedBreath: await breathing('Old breath', [3, 0, 3, 0], { deletedAt: new Date() }),
  };
  for (const [key, doc] of Object.entries(docs)) ids[key] = doc._id.toString();
});
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});

describe('GET /app/home', () => {
  it('returns first name, streak, Today’s pick, visible categories and recommended (both types)', async () => {
    const { body } = await get('/home').expect(200);
    const home = body.data;

    expect(home.firstName).toBe('Natasha');
    expect(home.stats).toEqual({ currentStreak: 8 });
    expect(home.todaysPick.title).toBe('Sleep one');
    expect(home.categories.map((c: { slug: string }) => c.slug)).toEqual(['calm-down', 'for-sleep']);
    expect(titles(home.recommended).sort()).toEqual(['Focus — box breathing', 'Short calm']);
  });

  it('has no Today’s pick when the featured practice is not published', async () => {
    await Practice.updateOne({ _id: ids.sleepOne }, { status: 'draft' });
    try {
      const { body } = await get('/home').expect(200);
      expect(body.data.todaysPick).toBeNull();
    } finally {
      await Practice.updateOne({ _id: ids.sleepOne }, { status: 'published' });
    }
  });

  it('requires a signed-in user', async () => {
    await request(app).get('/api/v1/app/home').expect(401);
  });
});

describe('GET /app/library', () => {
  it('lists only categories with a published practice, with counts and sortOrder', async () => {
    const { body } = await get('/library').expect(200);
    expect(body.data.categories).toEqual([
      expect.objectContaining({ slug: 'calm-down', practiceCount: 3, sortOrder: 1 }),
      expect.objectContaining({ slug: 'for-sleep', practiceCount: 1, sortOrder: 2 }),
    ]);
  });

  it('shows the 4 most played published meditations', async () => {
    const { body } = await get('/library').expect(200);
    expect(titles(body.data.popular)).toEqual(['Sleep one', 'Short calm', 'Long calm', 'Newest calm']);
  });

  it('paginates "see all" popular practices', async () => {
    const { body } = await get('/library/popular?page=2&limit=2').expect(200);
    expect(titles(body.data)).toEqual(['Long calm', 'Newest calm']);
    expect(body.meta).toEqual({ page: 2, limit: 2, total: 4, totalPage: 2 });

    await get('/library/popular?limit=500').expect(400);
  });
});

describe('GET /app/categories/:slug/practices', () => {
  it('lists newest first with chip counts', async () => {
    const { body } = await get('/categories/calm-down/practices').expect(200);
    expect(body.data.category.slug).toBe('calm-down');
    expect(body.data.counts).toEqual({ all: 3, under10: 1, over10: 2 });
    expect(titles(body.data.practices)).toEqual(['Newest calm', 'Long calm', 'Short calm']);
  });

  it('filters by duration (600 s counts as 10 min +)', async () => {
    const under = await get('/categories/calm-down/practices?duration=under10').expect(200);
    expect(titles(under.body.data.practices)).toEqual(['Short calm']);

    const over = await get('/categories/calm-down/practices?duration=over10').expect(200);
    expect(titles(over.body.data.practices)).toEqual(['Newest calm', 'Long calm']);
    // Counts don't depend on the selected chip.
    expect(over.body.data.counts).toEqual({ all: 3, under10: 1, over10: 2 });
  });

  it('hides empty categories (only drafts or only deleted) and unknown slugs', async () => {
    await get('/categories/for-mornings/practices').expect(404);
    await get('/categories/overthinking/practices').expect(404);
    await get('/categories/nope/practices').expect(404);
  });

  it('rejects an unknown duration filter', async () => {
    await get('/categories/calm-down/practices?duration=short').expect(400);
  });
});

describe('GET /app/practices/:id', () => {
  it('returns full meditation detail with category, narrator, duration, style and audio', async () => {
    const { body } = await get(`/practices/${ids.longCalm}`).expect(200);
    expect(body.data).toMatchObject({
      type: 'meditation',
      title: 'Long calm',
      durationSeconds: 900,
      narratorName: 'Elena Rostova',
      style: 'guided',
      category: { slug: 'calm-down', name: 'Calm down', color: '#DCE9E4' },
      audio: { url: '/audio/Long calm.m4a', durationSeconds: 900, codec: 'AAC' },
      isFavorite: false,
      pattern: null,
    });
  });

  it('turns stored keys into URLs: signed audio, public cover', async () => {
    const audioKey = `private/audio/${new Types.ObjectId().toString()}.m4a`;
    const coverKey = `public/practices/${new Types.ObjectId().toString()}.jpg`;
    await Practice.updateOne({ _id: ids.longCalm }, { 'meditation.audioUrl': audioKey, imageUrl: coverKey });
    try {
      const { body } = await get(`/practices/${ids.longCalm}`).expect(200);
      // Local driver in tests; with S3 these are presigned / CDN URLs.
      expect(body.data.audio.url).toMatch(new RegExp(`/media/${audioKey}$`));
      expect(body.data.imageUrl).toMatch(new RegExp(`/media/${coverKey}$`));
    } finally {
      await Practice.updateOne({ _id: ids.longCalm }, { 'meditation.audioUrl': '/audio/Long calm.m4a', imageUrl: '' });
    }
  });

  it('reports isFavorite for the current user only', async () => {
    await Favorite.create({ userId, practiceId: ids.longCalm });
    await Favorite.create({ userId: new Types.ObjectId(), practiceId: ids.shortCalm });

    expect((await get(`/practices/${ids.longCalm}`)).body.data.isFavorite).toBe(true);
    expect((await get(`/practices/${ids.shortCalm}`)).body.data.isFavorite).toBe(false);
    await Favorite.deleteMany({});
  });

  it('returns breathing detail with pattern, cycles per minute and session lengths', async () => {
    const { body } = await get(`/practices/${ids.calmBreath}`).expect(200);
    expect(body.data).toMatchObject({
      type: 'breathing',
      subtitle: 'Calm down — long exhale subtitle',
      pattern: { inhaleSec: 4, holdInSec: 2, exhaleSec: 6, holdOutSec: 0, text: '4 · 2 · 6', cyclesPerMinute: 5 },
      sessionLengthsMinutes: [1, 3, 5],
      durationSeconds: null,
      audio: null,
      category: null,
    });
  });

  it('is 404 for drafts and soft-deleted practices, 400 for a malformed id', async () => {
    await get(`/practices/${ids.draftCalm}`).expect(404);
    await get(`/practices/${ids.deletedCalm}`).expect(404);
    await get(`/practices/${ids.draftBreath}`).expect(404);
    await get(`/practices/${new Types.ObjectId()}`).expect(404);
    await get('/practices/not-an-id').expect(400);
  });
});

describe('GET /app/breathwork', () => {
  it('lists published breathing exercises with pattern and cycles per minute', async () => {
    const { body } = await get('/breathwork').expect(200);
    expect(titles(body.data.practices)).toEqual(['Calm down — long exhale', 'Focus — box breathing']);
    expect(body.data.practices[1].pattern).toMatchObject({ text: '4 · 4 · 4 · 4', cyclesPerMinute: 3.8 });
  });

  it('includes the phases in order, without zero-length holds', async () => {
    const { body } = await get('/breathwork').expect(200);
    const [calm, box] = body.data.practices;
    expect(calm.pattern.phases).toEqual([
      { type: 'inhale', seconds: 4 },
      { type: 'hold', seconds: 2 },
      { type: 'exhale', seconds: 6 },
    ]);
    expect(box.pattern.phases).toEqual([
      { type: 'inhale', seconds: 4 },
      { type: 'hold', seconds: 4 },
      { type: 'exhale', seconds: 4 },
      { type: 'hold', seconds: 4 },
    ]);

    const detail = await get(`/practices/${ids.calmBreath}`).expect(200);
    expect(detail.body.data.pattern.phases).toEqual(calm.pattern.phases);
  });
});

describe('GET /app/practices/:id/up-next', () => {
  it('returns the next practice in the category list', async () => {
    const { body } = await get(`/practices/${ids.newestCalm}/up-next`).expect(200);
    expect(body.data.reason).toBe('category');
    expect(body.data.practice.title).toBe('Long calm');
  });

  it('wraps round to the newest at the end of the category', async () => {
    const { body } = await get(`/practices/${ids.shortCalm}/up-next`).expect(200);
    expect(body.data.practice.title).toBe('Newest calm');
  });

  it('falls back to a recommended practice when the category has nothing else', async () => {
    const meditationNext = await get(`/practices/${ids.sleepOne}/up-next`).expect(200);
    expect(meditationNext.body.data).toMatchObject({ reason: 'recommended', practice: { title: 'Short calm' } });

    const breathingNext = await get(`/practices/${ids.boxBreath}/up-next`).expect(200);
    expect(breathingNext.body.data).toMatchObject({ reason: 'recommended', practice: { title: 'Short calm' } });
  });

  it('is 404 for a draft', async () => {
    await get(`/practices/${ids.draftCalm}/up-next`).expect(404);
  });
});

describe('one card shape everywhere', () => {
  it('returns the same keys from every list', async () => {
    const lists = [
      (await get('/home')).body.data.recommended,
      [(await get('/home')).body.data.todaysPick],
      (await get('/library')).body.data.popular,
      (await get('/library/popular')).body.data,
      (await get('/categories/calm-down/practices')).body.data.practices,
      (await get('/breathwork')).body.data.practices,
      [(await get(`/practices/${ids.newestCalm}/up-next`)).body.data.practice],
    ];
    for (const card of lists.flat()) {
      expect(Object.keys(card).sort()).toEqual(CARD_KEYS);
    }
  });

  it('never returns drafts or soft-deleted practices in any list', async () => {
    const hidden = ['Draft calm', 'Deleted calm', 'Morning draft', 'Overthinking gone', 'Sleep — 4-7-8', 'Old breath'];
    const responses = await Promise.all(
      ['/home', '/library', '/library/popular?limit=50', '/categories/calm-down/practices', '/breathwork'].map(get),
    );
    const everything = JSON.stringify(responses.map((r) => r.body));
    for (const title of hidden) expect(everything).not.toContain(title);
  });
});

describe('premium gating (requirePremium)', () => {
  afterEach(async () => {
    config.enforce_premium = false;
    await Subscription.deleteMany({});
  });

  it('is off by default (ENFORCE_PREMIUM unset)', async () => {
    await get(`/practices/${ids.longCalm}`).expect(200);
  });

  it('when enforced, needs a live premium subscription', async () => {
    config.enforce_premium = true;
    await get(`/practices/${ids.longCalm}`).expect(403);

    const base = {
      userId,
      plan: 'monthly',
      store: 'apple',
      startedAt: daysAgo(40),
      environment: 'production',
    };
    await Subscription.create({ ...base, originalTransactionId: 'expired', status: 'active', currentPeriodEnd: daysAgo(1) });
    await get(`/practices/${ids.longCalm}`).expect(403);

    await Subscription.create({ ...base, originalTransactionId: 'live', status: 'cancelled', currentPeriodEnd: new Date(Date.now() + DAY) });
    await get(`/practices/${ids.longCalm}`).expect(200);

    // Lists stay open.
    await get('/home').expect(200);
  });
});
