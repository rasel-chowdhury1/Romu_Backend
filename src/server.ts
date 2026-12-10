import dns from 'dns';
import { createServer, Server } from 'http';
import mongoose from 'mongoose';
import app from './app';
import config from './app/config';
import { checkConfig } from './app/config/checkConfig';
import createDefaultAdmin from './app/DB/createDefaultAdmin';
import { sweepUploadTmpDir } from './app/middleware/diskUpload';
import { logger } from './app/utils/logger';
import { bcryptRoundsWarning } from './app/utils/passwordHash';
import { startScheduledJobs, stopScheduledJobs } from './app/jobs';
import { storeNotificationService } from './app/modules/storeNotification/storeNotification.service';

// Optional override for networks whose resolver can't do SRV lookups
// (mongodb+srv). Leave unset in containers/VPCs so private DNS keeps working.
if (config.dns_servers.length) {
  dns.setServers(config.dns_servers);
}

// How long in-flight requests get to finish on SIGTERM before we exit anyway.
const SHUTDOWN_TIMEOUT_MS = 10_000;

let server: Server | undefined;
let shuttingDown = false;

const warnAboutConfig = () => {
  if (!config.jwt_admin_access_secret) {
    logger.warn('JWT_ADMIN_ACCESS_SECRET is not set: Content Studio sign-in is disabled');
  } else if (config.jwt_admin_access_secret === config.jwt_access_secret) {
    logger.warn('JWT_ADMIN_ACCESS_SECRET must differ from JWT_ACCESS_SECRET');
  }
  if (config.NODE_ENV === 'production' && !config.cors_origins.length) {
    logger.warn('CORS_ORIGINS is not set: browsers (the Content Studio) cannot call the API');
  }
  const bcryptWarning = bcryptRoundsWarning();
  if (bcryptWarning) logger.warn(bcryptWarning);
};

async function main() {
  try {
    // Missing or invalid env keys stop the server here, not mid-request.
    const configProblems = checkConfig();
    if (configProblems.length) {
      throw new Error(`invalid configuration:\n  - ${configProblems.join('\n  - ')}`);
    }
    warnAboutConfig();

    const dbStartTime = Date.now();
    await mongoose.connect(config.database_url as string, {
      connectTimeoutMS: 10000,
    });
    logger.info(`MongoDB connected in ${Date.now() - dbStartTime}ms`);

    // Owner admin from ADMIN_EMAIL / ADMIN_PASSWORD (skipped when unset)
    createDefaultAdmin().catch((err) =>
      logger.error(`Default admin setup failed: ${(err as Error).message}`),
    );

    // Scheduled jobs; job_locks make them safe with several instances
    startScheduledJobs();

    // Temp uploads left over from a crash (aborted ones are removed at once)
    sweepUploadTmpDir()
      .then((n) => n && logger.info(`Removed ${n} stale temp upload(s)`))
      .catch((err) => logger.warn(`Temp upload sweep failed: ${(err as Error).message}`));

    server = createServer(app);
    server.listen(Number(config.port), () => {
      logger.info(`${config.project_name} server listening on http://${config.ip ?? '0.0.0.0'}:${config.port}`);
    });
  } catch (err) {
    logger.error(`Error starting the server: ${(err as Error).message}`);
    process.exit(1);
  }
}

// SIGTERM (docker stop, ECS task replacement) / SIGINT: stop taking work,
// let in-flight requests finish, then close MongoDB.
const shutdown = async (signal: string, exitCode = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received: shutting down`);

  const force = setTimeout(() => process.exit(exitCode || 1), SHUTDOWN_TIMEOUT_MS);
  force.unref();

  try {
    stopScheduledJobs();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    // Store notifications already acknowledged with 200 finish processing
    // (anything cut off is picked up by the retry job).
    await storeNotificationService.idle();
    await mongoose.disconnect();
  } finally {
    process.exit(exitCode);
  }
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('unhandledRejection', (err) => {
  logger.error(`Unhandled rejection: ${err instanceof Error ? err.stack : String(err)}`);
  void shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (err) => {
  logger.error(`Uncaught exception: ${err.stack ?? err.message}`);
  void shutdown('uncaughtException', 1);
});

main();
