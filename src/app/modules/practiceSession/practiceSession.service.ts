import httpStatus from 'http-status';
import mongoose, { ClientSession, Types } from 'mongoose';
import AppError from '../../error/AppError';
import { Practice } from '../practice/practice.model';
import { User } from '../user/user.model';
import { Favorite } from '../favorite/favorite.model';
import { PRACTICE_TYPE, PUBLISHED_FILTER } from '../practice/practice.constants';
import { PracticeDoc, toBreathingPhases } from '../practice/practice.serializer';
import { appContentService } from '../appContent/appContent.service';
import { PracticeSession } from './practiceSession.model';
import { TPracticeSession } from './practiceSession.interface';
import {
  BREATHING_SESSION_MINUTES,
  PRACTICE_SESSION_STATUS,
} from './practiceSession.constants';
import { computeStreaks, currentWeek, effectiveCurrentStreak, toLocalDate } from './streak';

type Id = Types.ObjectId | string;
type SessionDoc = TPracticeSession & { _id: Types.ObjectId };

// Client clocks drift; timestamps up to this far ahead of the server count as "now".
export const CLOCK_SKEW_MS = 2 * 60 * 1000;
// `started` sessions older than this are marked abandoned by the hourly job.
export const ABANDON_AFTER_HOURS = 24;

const DUPLICATE_KEY = 11000;

const badRequest = (message: string) => new AppError(httpStatus.BAD_REQUEST, message);

const assertNotFuture = (date: Date, field: string, now: Date) => {
  if (date.getTime() > now.getTime() + CLOCK_SKEW_MS) {
    throw badRequest(`${field} cannot be in the future`);
  }
};

// Seconds that count toward totals: meditation = time listened (already
// clamped to the audio length), breathing = the length the user picked.
export const countedSeconds = (session: Pick<TPracticeSession, 'listenedSeconds' | 'selectedMinutes' | 'patternSnapshot'>) =>
  session.patternSnapshot
    ? (session.selectedMinutes ?? 0) * 60
    : session.listenedSeconds ?? 0;

const clampListened = (seconds: number, practice: PracticeDoc | null) => {
  const max = practice?.meditation?.durationSeconds;
  return max != null ? Math.min(seconds, max) : seconds;
};

const findOwnSession = async (userId: Id, clientSessionId: string) => {
  const session = await PracticeSession.findOne({ clientSessionId }).lean<SessionDoc>();
  if (!session || session.userId.toString() !== userId.toString()) {
    throw new AppError(httpStatus.NOT_FOUND, 'Session not found');
  }
  return session;
};

// ---------------------------------------------------------------- start

const startSession = async (
  userId: Id,
  input: { clientSessionId: string; practiceId: string; selectedMinutes?: number; startedAt?: string },
  now = new Date(),
) => {
  const existing = await PracticeSession.findOne({ clientSessionId: input.clientSessionId }).lean<SessionDoc>();
  if (existing) return resolveDuplicateStart(existing, userId, input.practiceId);

  if (!Types.ObjectId.isValid(input.practiceId)) throw new AppError(httpStatus.NOT_FOUND, 'Practice not found');
  const practice = await Practice.findOne({ _id: input.practiceId, ...PUBLISHED_FILTER }).lean<PracticeDoc>();
  if (!practice) throw new AppError(httpStatus.NOT_FOUND, 'Practice not found');

  const isBreathing = practice.type === PRACTICE_TYPE.BREATHING;
  if (isBreathing && !BREATHING_SESSION_MINUTES.includes(input.selectedMinutes as 1 | 3 | 5)) {
    throw badRequest('selectedMinutes must be 1, 3 or 5 for a breathing exercise');
  }
  if (!isBreathing && input.selectedMinutes !== undefined) {
    throw badRequest('selectedMinutes is only for breathing exercises');
  }

  // Offline sessions are synced later with their real start time.
  const startedAt = input.startedAt ? new Date(input.startedAt) : now;
  assertNotFuture(startedAt, 'startedAt', now);

  try {
    return await mongoose.connection.transaction(async (tx) => {
      const [created] = await PracticeSession.create(
        [
          {
            userId,
            practiceId: practice._id,
            clientSessionId: input.clientSessionId,
            startedAt,
            ...(isBreathing && {
              selectedMinutes: input.selectedMinutes,
              patternSnapshot: {
                inhaleSec: practice.breathing!.inhaleSec,
                holdInSec: practice.breathing!.holdInSec ?? 0,
                exhaleSec: practice.breathing!.exhaleSec,
                holdOutSec: practice.breathing!.holdOutSec ?? 0,
              },
            }),
          },
        ],
        { session: tx },
      );
      // Counted once per session: retries return above without reaching here.
      await Practice.updateOne({ _id: practice._id }, { $inc: { playCount: 1 } }, { session: tx });
      return created.toObject() as SessionDoc;
    });
  } catch (err) {
    // Lost a race with a parallel start of the same session.
    if ((err as { code?: number }).code === DUPLICATE_KEY) {
      const winner = await PracticeSession.findOne({ clientSessionId: input.clientSessionId }).lean<SessionDoc>();
      if (winner) return resolveDuplicateStart(winner, userId, input.practiceId);
    }
    throw err;
  }
};

const resolveDuplicateStart = (existing: SessionDoc, userId: Id, practiceId: string) => {
  if (existing.userId.toString() !== userId.toString() || existing.practiceId.toString() !== practiceId) {
    throw new AppError(httpStatus.CONFLICT, 'clientSessionId is already used for another session');
  }
  return existing;
};

// ------------------------------------------------------------- progress

// Progress after completion (late offline queue) is ignored, not an error.
const updateProgress = async (userId: Id, clientSessionId: string, listenedSeconds: number) => {
  const session = await findOwnSession(userId, clientSessionId);
  if (session.status === PRACTICE_SESSION_STATUS.COMPLETED) return session;

  const practice = await Practice.findById(session.practiceId).lean<PracticeDoc>();
  const updated = await PracticeSession.findOneAndUpdate(
    { _id: session._id, status: { $ne: PRACTICE_SESSION_STATUS.COMPLETED } },
    { listenedSeconds: clampListened(listenedSeconds, practice) },
    { new: true },
  ).lean<SessionDoc>();

  return updated ?? (await PracticeSession.findById(session._id).lean<SessionDoc>())!;
};

// ------------------------------------------------------------- complete

// Recompute the user's streak from every completed day, so a session synced
// late (or out of order) lands on the right day. Runs inside the completion
// transaction.
const recomputeUserStats = async (userId: Id, addedSeconds: number, tx: ClientSession) => {
  const days = await PracticeSession.distinct('localDate', {
    userId,
    status: PRACTICE_SESSION_STATUS.COMPLETED,
  }).session(tx);

  const { latest, current, longest } = computeStreaks(days.filter((d): d is string => Boolean(d)));
  const user = await User.findById(userId).select('stats').session(tx).lean();
  const bestStreak = Math.max(user?.stats?.bestStreak ?? 0, current, longest);

  await User.updateOne(
    { _id: userId },
    {
      $set: {
        'stats.currentStreak': current,
        'stats.bestStreak': bestStreak,
        'stats.lastPracticeDate': latest,
      },
      $inc: { 'stats.totalSessions': 1, 'stats.totalSeconds': addedSeconds },
    },
    { session: tx },
  );
};

const completeSession = async (
  userId: Id,
  clientSessionId: string,
  input: { listenedSeconds?: number; cyclesCompleted?: number; pauseCount?: number; completedAt?: string },
  now = new Date(),
) => {
  const session = await findOwnSession(userId, clientSessionId);

  // Idempotent: completing again just returns the same summary.
  if (session.status === PRACTICE_SESSION_STATUS.COMPLETED) {
    return buildSummary(userId, session, now);
  }

  const completedAt = input.completedAt ? new Date(input.completedAt) : now;
  assertNotFuture(completedAt, 'completedAt', now);
  if (completedAt.getTime() < new Date(session.startedAt).getTime()) {
    throw badRequest('completedAt cannot be before startedAt');
  }

  const practice = await Practice.findById(session.practiceId).lean<PracticeDoc>();
  const isBreathing = Boolean(session.patternSnapshot);

  const completed = await mongoose.connection.transaction(async (tx) => {
    const user = await User.findById(userId).select('timezone').session(tx).lean();

    const fields: Partial<TPracticeSession> = {
      status: PRACTICE_SESSION_STATUS.COMPLETED,
      completedAt,
      localDate: toLocalDate(completedAt, user?.timezone),
    };
    if (isBreathing) {
      fields.cyclesCompleted = input.cyclesCompleted ?? 0;
      fields.pauseCount = input.pauseCount ?? 0;
    } else {
      fields.listenedSeconds = clampListened(input.listenedSeconds ?? session.listenedSeconds ?? 0, practice);
    }

    // Conditional: only one completion can win; the loser changes nothing.
    const updated = await PracticeSession.findOneAndUpdate(
      { _id: session._id, status: { $ne: PRACTICE_SESSION_STATUS.COMPLETED } },
      fields,
      { new: true, session: tx, runValidators: true },
    ).lean<SessionDoc>();

    if (updated) {
      await recomputeUserStats(userId, countedSeconds(updated), tx);
      return updated;
    }
    return PracticeSession.findById(session._id).session(tx).lean<SessionDoc>();
  });

  return buildSummary(userId, completed!, now);
};

// -------------------------------------------------------------- summary

// Everything the meditation / breathing completion screens show.
const buildSummary = async (userId: Id, session: SessionDoc, now = new Date()) => {
  const user = await User.findById(userId).select('timezone stats').lean();
  const week = currentWeek(user?.timezone, now);

  const [weekDays, favorite, upNext] = await Promise.all([
    PracticeSession.distinct('localDate', {
      userId,
      status: PRACTICE_SESSION_STATUS.COMPLETED,
      localDate: { $gte: week[0].date, $lte: week[6].date },
    }),
    Favorite.exists({ userId, practiceId: session.practiceId }),
    appContentService
      .getUpNext(session.practiceId.toString())
      .catch(() => ({ reason: null, practice: null })), // practice unpublished since
  ]);
  const done = new Set(weekDays as string[]);

  const seconds = countedSeconds(session);
  const snapshot = session.patternSnapshot;

  return {
    session: {
      clientSessionId: session.clientSessionId,
      practiceId: session.practiceId.toString(),
      status: session.status,
      startedAt: session.startedAt,
      completedAt: session.completedAt,
      localDate: session.localDate,
    },
    seconds,
    minutes: Math.round(seconds / 60),
    stats: {
      currentStreak: effectiveCurrentStreak(user?.stats, user?.timezone, now),
      bestStreak: user?.stats?.bestStreak ?? 0,
      totalSessions: user?.stats?.totalSessions ?? 0,
    },
    week: week.map((d) => ({ ...d, done: done.has(d.date) })),
    isFavorite: Boolean(favorite),
    upNext,
    breathing: snapshot
      ? {
          selectedMinutes: session.selectedMinutes ?? null,
          cyclesCompleted: session.cyclesCompleted ?? 0,
          pauseCount: session.pauseCount ?? 0,
          phases: toBreathingPhases(snapshot),
        }
      : null,
  };
};

// ---------------------------------------------------------------- jobs

const abandonStaleSessions = async (now = new Date()) => {
  const cutoff = new Date(now.getTime() - ABANDON_AFTER_HOURS * 60 * 60 * 1000);
  const result = await PracticeSession.updateMany(
    { status: PRACTICE_SESSION_STATUS.STARTED, startedAt: { $lt: cutoff } },
    { status: PRACTICE_SESSION_STATUS.ABANDONED },
  );
  return result.modifiedCount;
};

export const practiceSessionService = {
  startSession,
  updateProgress,
  completeSession,
  abandonStaleSessions,
};
