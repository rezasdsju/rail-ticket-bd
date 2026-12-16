import express, { type Express } from 'express';
import { errorHandler } from './http/middleware/error-handler.js';
import { notFoundHandler } from './http/middleware/not-found.js';
import { requestContext } from './http/middleware/request-context.js';
import { requestLogger } from './http/middleware/request-logger.js';
import { createApiRouter } from './http/routes.js';
import {
  createAuthMiddleware,
  MongoSessionRepository,
  type SessionRepository,
} from './modules/auth/public.js';
import {
  CatalogService,
  MongoCatalogRepository,
  type CatalogRepository,
} from './modules/catalog/public.js';

export interface AppDependencies {
  catalogRepository?: CatalogRepository;
  sessionRepository?: SessionRepository;
  clock?: () => Date;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();
  const clock = deps.clock ?? (() => new Date());

  const catalogRepository = deps.catalogRepository ?? new MongoCatalogRepository();
  const sessionRepository = deps.sessionRepository ?? new MongoSessionRepository();
  const catalogService = new CatalogService(catalogRepository, clock);
  const auth = createAuthMiddleware(sessionRepository, clock);

  app.disable('x-powered-by');
  app.use(requestContext);
  app.use(requestLogger);
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', createApiRouter({ catalogService, auth }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
