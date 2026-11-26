import cron, { TaskContext } from 'node-cron';
import { logger } from '../utils/logger';
import { cleanupUnverifiedUsers } from './cleanupUnverifiedUsers';
import { runExclusive } from './jobLock';
import { practiceSessionService } from '../modules/practiceSession/practiceSession.service';

// Every instance schedules every job; the job_locks claim makes sure each
// tick runs on exactly one of them (see ./jobLock.ts).
export const runJob =
  (name: string, job: () => Promise<string | null>) =>
  async (ctx?: Pick<TaskContext, 'date'>) => {
    try {
      const outcome = await runExclusive(name, ctx?.date ?? new Date(), job);
      if (outcome.ran && outcome.result) logger.info(`${name}: ${outcome.result}`);
    } catch (err) {
      logger.error(`${name} crashed: ${(err as Error).message}`);
    }
  };

// Started from src/server.ts after MongoDB connects. Schedules use the
// server's timezone; these jobs don't depend on it.
export const startScheduledJobs = () => {
  // Hourly, at minute 15
  cron.schedule(
    '15 * * * *',
    runJob('unverified-user-cleanup', async () => {
      const { deleted, failed } = await cleanupUnverifiedUsers();
      return deleted || failed ? `${deleted} deleted, ${failed} failed` : null;
    }),
  );

  // Hourly, at minute 45: sessions still `started` after 24 h
  cron.schedule(
    '45 * * * *',
    runJob('abandoned-sessions', async () => {
      const count = await practiceSessionService.abandonStaleSessions();
      return count ? `${count} marked abandoned` : null;
    }),
  );
};

export const stopScheduledJobs = () => {
  cron.getTasks().forEach((task) => task.stop());
};
