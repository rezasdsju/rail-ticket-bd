import { Router } from 'express';
import { healthRouter } from '../modules/platform/public.js';
import { createCatalogRouter, type CatalogService } from '../modules/catalog/public.js';
import type { AuthMiddleware } from '../modules/auth/public.js';

export interface ApiRouterDependencies {
  catalogService: CatalogService;
  auth: AuthMiddleware;
}

export function createApiRouter(deps: ApiRouterDependencies): Router {
  const router = Router();

  router.use('/health', healthRouter);
  router.use(createCatalogRouter(deps));

  return router;
}
