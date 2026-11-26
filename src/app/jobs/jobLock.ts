import os from 'os';
import { JobLock } from '../modules/jobLock/jobLock.model';

// Keep a claimed run long enough that no instance can claim it again, even
// with clock skew between instances.
export const JOB_LOCK_TTL_MS = 6 * 60 * 60 * 1000;

const OWNER = `${os.hostname()}:${process.pid}`;

// The run a cron tick belongs to: its scheduled time, floored to the minute,
// so every instance derives the same key for the same tick.
export const runKey = (job: string, scheduledAt: Date) => {
  const minute = new Date(scheduledAt);
  minute.setUTCSeconds(0, 0);
  return `${job}:${minute.toISOString()}`;
};

const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

// Runs `fn` only on the instance that claims this run first. Returns
// `{ ran: false }` on every other instance. The lock is never released:
// releasing would let a late instance run the same tick again.
export const runExclusive = async <T>(
  job: string,
  scheduledAt: Date,
  fn: () => Promise<T>,
): Promise<{ ran: true; result: T } | { ran: false }> => {
  const now = new Date();
  try {
    await JobLock.create({
      _id: runKey(job, scheduledAt),
      job,
      owner: OWNER,
      lockedAt: now,
      expiresAt: new Date(now.getTime() + JOB_LOCK_TTL_MS),
    });
  } catch (err) {
    if (isDuplicateKey(err)) return { ran: false };
    throw err;
  }
  return { ran: true, result: await fn() };
};
