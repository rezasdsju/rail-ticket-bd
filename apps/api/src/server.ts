import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { logger } from './shared/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const app = createApp();
const server = createServer(app);
let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  logger.info({ signal }, 'shutdown_started');

  const forceTimer = setTimeout(() => {
    logger.error('shutdown_timed_out');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  server.close((closeError) => {
    void (async () => {
      try {
        await disconnectMongo();
      } catch (error) {
        logger.error({ err: error }, 'mongodb_disconnect_failed');
      }

      clearTimeout(forceTimer);

      if (closeError) {
        logger.error({ err: closeError }, 'http_server_close_failed');
        process.exit(1);
      }

      logger.info({ signal }, 'shutdown_complete');
      process.exit(0);
    })();
  });
}

server.on('error', (error) => {
  logger.fatal({ err: error }, 'http_server_error');
  process.exit(1);
});

server.listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT, nodeEnv: env.NODE_ENV }, 'api_listening');

  // Do not block HTTP startup on MongoDB: liveness stays 200 and readiness
  // reports 503 until the database is reachable.
  void connectMongo().catch((error: unknown) => {
    logger.warn({ err: error }, 'mongodb_unavailable_at_startup_readiness_will_report_not_ready');
  });
});

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'uncaught_exception');
  shutdown('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled_rejection');
});
