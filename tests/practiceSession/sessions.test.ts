import { randomUUID } from 'crypto';
import request from 'supertest';
import { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { practiceSessionService as svc } from '../../src/app/modules/practiceSession/practiceSession.service';
import { appContentService } from '../../src/app/modules/appContent/appContent.service';
import { profileService } from '../../src/app/modules/profile/profile.service';
import { PracticeSession } from '../../src/app/modules/practiceSession/practiceSession.model';
import { Practice } from '../../src/app/modules/practice/practice.model';
import { Category } from '../../src/app/modules/category/category.model';
import { Favorite } from '../../src/app/modules/favorite/favorite.model';
import { User } from '../../src/app/modules/user/user.model';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';

const HOUR = 3_600_000;
let userId: Types.ObjectId;
let token: string;
let meditationId: string; // 600 s
let breathingId: string; // 4 Â· 2 Â· 6
let draftId: string;

const stats = async () => (await User.findById(userId).lean())!.stats;

// One session ending at `completedIso`, started 10 min earlier; "now" is a
// minute after completion unless given.
const run = async (
  completedIso: string,
  opts: { practiceId?: string; now?: Date; listenedSeconds?: number; selectedMinutes?: number } = {},
) => {
  const id = randomUUID();
  const completedAt = new Date(completedIso);
  const now = opts.now ?? new Date(completedAt.getTime() + 60_000);
  const practiceId = opts.practiceId ?? meditationId;

  await svc.startSession(
    userId,
    {
      clientSessionId: id,
      practiceId,
      selectedMinutes: opts.selectedMinutes,
      startedAt: new Date(completedAt.getTime() - 10 * 60_000).toISOString(),
    },
    now,
  );
  return svc.completeSession(
    userId,
    id,
    { listenedSeconds: opts.listenedSeconds ?? 300, cyclesCompleted: 12, pauseCount: 0, completedAt: completedAt.toISOString() },
    now,
  );
};

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});

beforeEach(async () => {
  const user = await createVerifiedUser('natasha@example.com');
  userId = user._id;
  token = (await authServices.login({ email: 'natasha@example.com', password: PASSWORD })).accessToken;

  const category = await Category.create({ slug: 'calm-down', name: 'Calm down' });
  const base = { status: 'published', publishedAt: new Date('2026-01-01') };
  meditationId = (await Practice.create({
    ...base, type: 'meditation', title: 'Ten minutes',
    meditation: { categoryId: category._id, style: 'guided', durationSeconds: 600 },
  }))._id.toString();
  breathingId = (await Practice.create({
    ...base, type: 'breathing', title: 'Calm down â€” long exhale',
    breathing: { inhaleSec: 4, holdInSec: 2, exhaleSec: 6, holdOutSec: 0 },
  }))._id.toString();
  draftId = (await Practice.create({
    type: 'meditation', title: 'Draft', status: 'draft',
    meditation: { categoryId: category._id, style: 'guided', durationSeconds: 300 },
  }))._id.toString();
});

afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('start', () => {
  it('is idempotent on clientSessionId and counts one play', async () => {
    const input = { clientSessionId: randomUUID(), practiceId: meditationId };
    const a = await svc.startSession(userId, input);
    const b = await svc.startSession(userId, input);

    expect(b._id).toEqual(a._id);
    expect(await PracticeSession.countDocuments()).toBe(1);
    expect((await Practice.findById(meditationId))!.playCount).toBe(1);
  });

  it('counts one play even for parallel starts of the same session', async () => {
    const input = { clientSessionId: randomUUID(), practiceId: meditationId };
    await Promise.all([svc.startSession(userId, input), svc.startSession(userId, input), svc.startSession(userId, input)]);
    expect(await PracticeSession.countDocuments()).toBe(1);
    expect((await Practice.findById(meditationId))!.playCount).toBe(1);
  });

  it('rejects reusing a clientSessionId for another practice or another user', async () => {
    const clientSessionId = randomUUID();
    await svc.startSession(userId, { clientSessionId, practiceId: meditationId });

    await expect(svc.startSession(userId, { clientSessionId, practiceId: breathingId, selectedMinutes: 3 }))
      .rejects.toThrow(/already used/);
    await expect(svc.startSession(new Types.ObjectId(), { clientSessionId, practiceId: meditationId }))
      .rejects.toThrow(/already used/);
  });

  it('requires selectedMinutes 1, 3 or 5 for breathing and copies the pattern', async () => {
    await expect(svc.startSession(userId, { clientSessionId: randomUUID(), practiceId: breathingId }))
      .rejects.toThrow(/1, 3 or 5/);
    await expect(svc.startSession(userId, { clientSessionId: randomUUID(), practiceId: breathingId, selectedMinutes: 2 }))
      .rejects.toThrow(/1, 3 or 5/);

    const s = await svc.startSession(userId, { clientSessionId: randomUUID(), practiceId: breathingId, selectedMinutes: 3 });
    expect(s.patternSnapshot).toEqual({ inhaleSec: 4, holdInSec: 2, exhaleSec: 6, holdOutSec: 0 });
  });

  it('rejects selectedMinutes on a meditation, unpublished practices, and future start times', async () => {
    await expect(svc.startSession(userId, { clientSessionId: randomUUID(), practiceId: meditationId, selectedMinutes: 3 }))
      .rejects.toThrow(/only for breathing/);
    await expect(svc.startSession(userId, { clientSessionId: randomUUID(), practiceId: draftId }))
      .rejects.toThrow(/Practice not found/);
    await expect(svc.startSession(userId, {
      clientSessionId: randomUUID(), practiceId: meditationId, startedAt: new Date(Date.now() + HOUR).toISOString(),
    })).rejects.toThrow(/startedAt cannot be in the future/);
    // Small clock drift is tolerated.
    await expect(svc.startSession(userId, {
      clientSessionId: randomUUID(), practiceId: meditationId, startedAt: new Date(Date.now() + 60_000).toISOString(),
    })).resolves.toBeDefined();
  });
});

describe('progress', () => {
  it('clamps to the audio length and is ignored after completion', async () => {
    const id = randomUUID();
    await svc.startSession(userId, { clientSessionId: id, practiceId: meditationId });

    expect((await svc.updateProgress(userId, id, 264)).listenedSeconds).toBe(264);
    expect((await svc.updateProgress(userId, id, 5000)).listenedSeconds).toBe(600);

    await svc.completeSession(userId, id, { listenedSeconds: 500 });
    expect((await svc.updateProgress(userId, id, 10)).listenedSeconds).toBe(500);
  });

  it('is 404 for someone elseâ€™s session', async () => {
    const id = randomUUID();
    await svc.startSession(userId, { clientSessionId: id, practiceId: meditationId });
    await expect(svc.updateProgress(new Types.ObjectId(), id, 10)).rejects.toThrow(/Session not found/);
  });
});

describe('complete', () => {
  it('is idempotent: same summary, stats counted once', async () => {
    const id = randomUUID();
    await svc.startSession(userId, { clientSessionId: id, practiceId: meditationId });
    const first = await svc.completeSession(userId, id, { listenedSeconds: 420 });
    const second = await svc.completeSession(userId, id, { listenedSeconds: 9 });

    expect(second).toEqual(first);
    expect(await stats()).toMatchObject({ totalSessions: 1, totalSeconds: 420 });
  });

  it('counts parallel completions of the same session once', async () => {
    const id = randomUUID();
    await svc.startSession(userId, { clientSessionId: id, practiceId: meditationId });
    await Promise.all([1, 2, 3].map(() => svc.completeSession(userId, id, { listenedSeconds: 300 })));
    expect(await stats()).toMatchObject({ totalSessions: 1, totalSeconds: 300 });
  });

  it('clamps listenedSeconds to the practice duration', async () => {
    const summary = await run('2026-11-20T10:00:00Z', { listenedSeconds: 9999 });
    expect(summary).toMatchObject({ seconds: 600, minutes: 10 });
    expect(await stats()).toMatchObject({ totalSeconds: 600 });
  });

  it('counts breathing as selectedMinutes Ã— 60 and returns breathing details from the snapshot', async () => {
    const id = randomUUID();
    await svc.startSession(userId, { clientSessionId: id, practiceId: breathingId, selectedMinutes: 3 });
    // The admin edits the pattern after the session started.
    await Practice.updateOne({ _id: breathingId }, { 'breathing.exhaleSec': 8 });

    const summary = await svc.completeSession(userId, id, { cyclesCompleted: 15, pauseCount: 0 });

    expect(summary).toMatchObject({ seconds: 180, minutes: 3 });
    expect(summary.breathing).toEqual({
      selectedMinutes: 3,
      cyclesCompleted: 15,
      pauseCount: 0,
      phases: [
        { type: 'inhale', seconds: 4 },
        { type: 'hold', seconds: 2 },
        { type: 'exhale', seconds: 6 },
      ],
    });
  });

  it('validates completedAt: not before startedAt, not in the future', async () => {
    const id = randomUUID();
    const startedAt = new Date(Date.now() - HOUR);
    await svc.startSession(userId, { clientSessionId: id, practiceId: meditationId, startedAt: startedAt.toISOString() });

    await expect(svc.completeSession(userId, id, { completedAt: new Date(startedAt.getTime() - 1000).toISOString() }))
      .rejects.toThrow(/before startedAt/);
    await expect(svc.completeSession(userId, id, { completedAt: new Date(Date.now() + HOUR).toISOString() }))
      .rejects.toThrow(/in the future/);
    expect((await PracticeSession.findOne({ clientSessionId: id }))!.status).toBe('started');
  });

  it('can complete a session the abandon job already marked abandoned (late sync)', async () => {
    const id = randomUUID();
    await svc.startSession(userId, { clientSessionId: id, practiceId: meditationId, startedAt: new Date(Date.now() - 30 * HOUR).toISOString() });
    await svc.abandonStaleSessions();

    const summary = await svc.completeSession(userId, id, {
      listenedSeconds: 300,
      completedAt: new Date(Date.now() - 29 * HOUR).toISOString(),
    });
    expect(summary.session.status).toBe('completed');
  });

  it('includes isFavorite and up next', async () => {
    await Favorite.create({ userId, practiceId: meditationId });
    const summary = await run('2026-11-20T10:00:00Z');
    expect(summary.isFavorite).toBe(true);
    expect(summary.upNext).toHaveProperty('reason');
  });
});

describe('streaks', () => {
  it('counts consecutive days', async () => {
    await run('2026-11-20T10:00:00Z');
    await run('2026-11-21T10:00:00Z');
    const summary = await run('2026-11-22T10:00:00Z');

    expect(summary.stats).toMatchObject({ currentStreak: 3, bestStreak: 3, totalSessions: 3 });
    expect(await stats()).toMatchObject({ currentStreak: 3, lastPracticeDate: '2026-11-22' });
  });

  it('resets after a gap and keeps the best streak', async () => {
    await run('2026-11-20T10:00:00Z');
    await run('2026-11-21T10:00:00Z');
    const summary = await run('2026-11-23T10:00:00Z');

    expect(summary.stats).toMatchObject({ currentStreak: 1, bestStreak: 2 });
  });

  it('counts two sessions on the same day once for the streak, twice for totals', async () => {
    await run('2026-11-20T08:00:00Z');
    const summary = await run('2026-11-20T20:00:00Z');
    expect(summary.stats).toMatchObject({ currentStreak: 1, totalSessions: 2 });
  });

  it('uses the userâ€™s timezone at the midnight boundary', async () => {
    await User.updateOne({ _id: userId }, { timezone: 'Europe/Vilnius' }); // UTC+2 in November
    // 23:30 local on the 24th, then 00:30 local on the 25th: one hour apart, two days.
    await run('2026-11-24T21:30:00Z');
    const summary = await run('2026-11-24T22:30:00Z');

    expect(summary.session.localDate).toBe('2026-11-25');
    expect(summary.stats.currentStreak).toBe(2);
  });

  it('keeps each session on the day it happened when the user changes timezone', async () => {
    await User.updateOne({ _id: userId }, { timezone: 'Europe/Vilnius' });
    const first = await run('2026-11-24T21:00:00Z'); // 23:00 on the 24th in Vilnius
    await User.updateOne({ _id: userId }, { timezone: 'America/New_York' });
    const second = await run('2026-11-25T20:00:00Z'); // 15:00 on the 25th in New York

    expect(first.session.localDate).toBe('2026-11-24');
    expect(second.session.localDate).toBe('2026-11-25');
    expect(second.stats.currentStreak).toBe(2);
  });

  it('places offline sessions synced late and out of order on the right days', async () => {
    const now = new Date('2026-11-22T12:00:00Z');
    await run('2026-11-22T09:00:00Z', { now }); // synced first
    expect((await stats()).currentStreak).toBe(1);

    await run('2026-11-20T09:00:00Z', { now }); // two days earlier
    expect((await stats())).toMatchObject({ currentStreak: 1, lastPracticeDate: '2026-11-22' });

    const summary = await run('2026-11-21T09:00:00Z', { now }); // fills the gap
    expect(summary.stats).toMatchObject({ currentStreak: 3, bestStreak: 3 });
  });

  it('records the best streak from a past run that only appears after a late sync', async () => {
    const now = new Date('2026-11-25T12:00:00Z');
    await run('2026-11-25T09:00:00Z', { now });
    await run('2026-11-20T09:00:00Z', { now });
    const summary = await run('2026-11-21T09:00:00Z', { now });

    expect(summary.stats).toMatchObject({ currentStreak: 1, bestStreak: 2 });
  });

  it('shows a broken streak as 0 when read, without losing the best streak', async () => {
    await run('2026-11-19T10:00:00Z');
    await run('2026-11-20T10:00:00Z');

    const twoDaysLater = new Date('2026-11-22T10:00:00Z');
    const nextDay = new Date('2026-11-21T10:00:00Z');

    expect((await appContentService.getHome(userId.toString(), nextDay)).stats.currentStreak).toBe(2);
    expect((await appContentService.getHome(userId.toString(), twoDaysLater)).stats.currentStreak).toBe(0);

    const profile = await profileService.getProfile(userId.toString(), twoDaysLater);
    expect(profile.stats).toMatchObject({ currentStreak: 0, bestStreak: 2 });

    // Stored value is untouched; only the read is zeroed.
    expect((await stats()).currentStreak).toBe(2);
  });

  it('returns the week row for the userâ€™s current week', async () => {
    const wednesday = new Date('2026-11-25T12:00:00Z');
    await run('2026-11-23T09:00:00Z', { now: wednesday }); // Monday
    await run('2026-11-21T09:00:00Z', { now: wednesday }); // previous week's Saturday
    const summary = await run('2026-11-25T09:00:00Z', { now: wednesday });

    expect(summary.week.map((d) => d.done)).toEqual([true, false, true, false, false, false, false]);
    expect(summary.week.map((d) => d.isToday)).toEqual([false, false, true, false, false, false, false]);
    expect(summary.week[0]).toMatchObject({ date: '2026-11-23', label: 'M' });
  });
});

describe('HTTP: /app/sessions', () => {
  it('start â†’ progress â†’ complete', async () => {
    const clientSessionId = randomUUID();
    const auth = { Authorization: `Bearer ${token}` };

    await request(app).post('/api/v1/app/sessions/start').set(auth)
      .send({ clientSessionId, practiceId: meditationId }).expect(200);
    await request(app).patch(`/api/v1/app/sessions/${clientSessionId}/progress`).set(auth)
      .send({ listenedSeconds: 264 }).expect(200);
    const res = await request(app).post(`/api/v1/app/sessions/${clientSessionId}/complete`).set(auth)
      .send({}).expect(200);

    expect(res.body.data).toMatchObject({ seconds: 264, minutes: 4, stats: { currentStreak: 1, totalSessions: 1 } });
  });

  it('validates the body', async () => {
    await request(app).post('/api/v1/app/sessions/start').set('Authorization', `Bearer ${token}`)
      .send({ clientSessionId: 'not-a-uuid', practiceId: meditationId }).expect(400);
  });
});

describe('profile', () => {
  it('returns identity, totals in minutes and no subscription', async () => {
    await run('2026-11-20T10:00:00Z', { listenedSeconds: 600 });
    await run('2026-11-21T10:00:00Z', { listenedSeconds: 330 });

    const res = await request(app).get('/api/v1/app/profile').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.data).toMatchObject({
      email: 'natasha@example.com',
      name: 'Natasha',
      avatarUrl: null,
      stats: { totalSessions: 2, totalMinutes: 16, bestStreak: 2 },
      subscription: null,
    });
    expect(res.body.data.memberSince).toBeTruthy();
  });

  it('summarises a live subscription', async () => {
    await Subscription.create({
      userId, plan: 'yearly', store: 'apple', originalTransactionId: 'orig-1', status: 'trial',
      trialEndsAt: new Date(Date.now() + 3 * 24 * HOUR), currentPeriodEnd: new Date(Date.now() + 3 * 24 * HOUR),
      startedAt: new Date(), environment: 'production',
    });
    const profile = await profileService.getProfile(userId.toString());
    expect(profile.subscription).toMatchObject({ plan: 'yearly', status: 'trial', store: 'apple' });
  });
});

describe('abandon job', () => {
  it('marks sessions still started after 24h as abandoned, leaving others alone', async () => {
    const make = (hoursAgo: number, status = 'started') =>
      PracticeSession.create({
        userId, practiceId: meditationId, clientSessionId: randomUUID(), status,
        startedAt: new Date(Date.now() - hoursAgo * HOUR),
        ...(status === 'completed' && { completedAt: new Date(), localDate: '2026-11-20' }),
      });
    const stale = await make(25);
    const fresh = await make(23);
    const done = await make(48, 'completed');

    expect(await svc.abandonStaleSessions()).toBe(1);
    expect((await PracticeSession.findById(stale._id))!.status).toBe('abandoned');
    expect((await PracticeSession.findById(fresh._id))!.status).toBe('started');
    expect((await PracticeSession.findById(done._id))!.status).toBe('completed');
  });
});
