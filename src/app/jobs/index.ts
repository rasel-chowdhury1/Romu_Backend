import cron from 'node-cron';
import { logger } from '../utils/logger';
import { cleanupUnverifiedUsers } from './cleanupUnverifiedUsers';
import { practiceSessionService } from '../modules/practiceSession/practiceSession.service';

const runJob = (name: string, job: () => Promise<string | null>) => async () => {
  try {
    const summary = await job();
    if (summary) logger.info(`${name}: ${summary}`);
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
    runJob('Unverified-user cleanup', async () => {
      const { deleted, failed } = await cleanupUnverifiedUsers();
      return deleted || failed ? `${deleted} deleted, ${failed} failed` : null;
    }),
  );

  // Hourly, at minute 45: sessions still `started` after 24 h
  cron.schedule(
    '45 * * * *',
    runJob('Abandoned sessions', async () => {
      const count = await practiceSessionService.abandonStaleSessions();
      return count ? `${count} marked abandoned` : null;
    }),
  );
};
