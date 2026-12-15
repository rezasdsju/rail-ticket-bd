import express, { type Express } from 'express';
import { errorHandler } from './http/middleware/error-handler.js';
import { notFoundHandler } from './http/middleware/not-found.js';
import { requestContext } from './http/middleware/request-context.js';
import { requestLogger } from './http/middleware/request-logger.js';
import { apiRouter } from './http/routes.js';

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(requestContext);
  app.use(requestLogger);
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', apiRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
