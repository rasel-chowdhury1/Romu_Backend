import cron, { TaskContext } from 'node-cron';
import { logger } from '../utils/logger';
import { cleanupUnverifiedUsers } from './cleanupUnverifiedUsers';
import { runExclusive } from './jobLock';
import { practiceSessionService } from '../modules/practiceSession/practiceSession.service';
import { storeNotificationService } from '../modules/storeNotification/storeNotification.service';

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

  startBillingJobs();
};

// Registered separately so tests can see the schedule list.
export const BILLING_JOBS = {
  // Every 10 minutes: store notifications that failed or were never processed
  retryStoreNotifications: '*/10 * * * *',
  // Daily at 03:30: Google voided purchases (refunds whose notification was missed)
  googleVoidedPurchases: '30 3 * * *',
};

export const startBillingJobs = () => {
  cron.schedule(
    BILLING_JOBS.retryStoreNotifications,
    runJob('store-notification-retry', async () => {
      const { due, processed } = await storeNotificationService.retryUnprocessed();
      return due ? `${processed}/${due} processed` : null;
    }),
  );
  cron.schedule(
    BILLING_JOBS.googleVoidedPurchases,
    runJob('google-voided-purchases', async () => {
      const { voided, added } = await storeNotificationService.syncGoogleVoidedPurchases();
      return added ? `${added} new of ${voided} voided purchases` : null;
    }),
  );
};

export const stopScheduledJobs = () => {
  cron.getTasks().forEach((task) => task.stop());
};
