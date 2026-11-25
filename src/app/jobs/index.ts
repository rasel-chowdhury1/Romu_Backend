import cron from 'node-cron';
import { logger } from '../utils/logger';
import { cleanupUnverifiedUsers } from './cleanupUnverifiedUsers';

// Started from src/server.ts after MongoDB connects. Schedules use the
// server's timezone; these jobs don't depend on it.
export const startScheduledJobs = () => {
  // Hourly, at minute 15
  cron.schedule('15 * * * *', async () => {
    try {
      const { deleted, failed } = await cleanupUnverifiedUsers();
      if (deleted || failed) {
        logger.info(`Unverified-user cleanup: ${deleted} deleted, ${failed} failed`);
      }
    } catch (err) {
      logger.error(`Unverified-user cleanup crashed: ${(err as Error).message}`);
    }
  });
};
