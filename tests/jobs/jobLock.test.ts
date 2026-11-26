import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { runExclusive, runKey } from '../../src/app/jobs/jobLock';
import { runJob } from '../../src/app/jobs';
import { JobLock } from '../../src/app/modules/jobLock/jobLock.model';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const tick = new Date('2026-11-26T10:45:00.000Z');

describe('job lock', () => {
  it('runs a tick once when two instances fire at the same time', async () => {
    const job = jest.fn().mockResolvedValue('done');

    const outcomes = await Promise.all([
      runExclusive('abandoned-sessions', tick, job),
      runExclusive('abandoned-sessions', new Date(tick.getTime() + 900), job), // other clock, same minute
    ]);

    expect(job).toHaveBeenCalledTimes(1);
    expect(outcomes.filter((o) => o.ran)).toHaveLength(1);
    expect(await JobLock.countDocuments()).toBe(1);
  });

  it('runs once through the cron wrapper, across many parallel instances', async () => {
    const job = jest.fn().mockResolvedValue(null);
    const instance = runJob('unverified-user-cleanup', job);

    await Promise.all(Array.from({ length: 5 }, () => instance({ date: tick })));

    expect(job).toHaveBeenCalledTimes(1);
  });

  it('does not run the same tick again after the first run finished', async () => {
    const job = jest.fn().mockResolvedValue(null);
    await runExclusive('x', tick, job);
    await runExclusive('x', tick, job);
    expect(job).toHaveBeenCalledTimes(1);
  });

  it('runs the next tick and other jobs independently', async () => {
    const job = jest.fn().mockResolvedValue(null);
    await runExclusive('x', tick, job);
    await runExclusive('x', new Date(tick.getTime() + 60 * 60 * 1000), job);
    await runExclusive('y', tick, job);
    expect(job).toHaveBeenCalledTimes(3);
  });

  it('keys runs by job and scheduled minute, with a TTL', async () => {
    expect(runKey('x', new Date('2026-11-26T10:45:37.120Z'))).toBe('x:2026-11-26T10:45:00.000Z');

    await runExclusive('x', tick, async () => null);
    const lock = await JobLock.findById(runKey('x', tick));
    expect(lock!.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const indexes = await JobLock.collection.indexes();
    expect(indexes.find((i) => i.key.expiresAt)).toMatchObject({ expireAfterSeconds: 0 });
  });

  it('a job that throws still holds the lock, so it is not retried twice in one tick', async () => {
    const failing = jest.fn().mockRejectedValue(new Error('boom'));
    await expect(runExclusive('x', tick, failing)).rejects.toThrow('boom');
    await expect(runExclusive('x', tick, failing)).resolves.toEqual({ ran: false });
  });
});
