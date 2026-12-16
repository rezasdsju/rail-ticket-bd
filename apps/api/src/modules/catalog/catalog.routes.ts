import { Router } from 'express';
import type { AuthMiddleware } from '../auth/public.js';
import { createCatalogController } from './catalog.controller.js';
import type { CatalogService } from './catalog.service.js';

export interface CatalogRouterDependencies {
  catalogService: CatalogService;
  auth: AuthMiddleware;
}

export function createCatalogRouter(deps: CatalogRouterDependencies): Router {
  const router = Router();
  const controller = createCatalogController(deps.catalogService);

  // Public catalog/search/availability endpoints (OpenAPI security: []).
  router.get('/stations', controller.listStations);
  router.get('/search', controller.search);
  router.get('/departures/:departureId', controller.getDepartureDetail);
  router.get('/departures/:departureId/seats', controller.getSeatMap);

  // Operator/admin catalog management. `catalog:write` is granted to operators
  // and admins only; ownership is enforced in the service (AR-18).
  router.use('/operator', deps.auth.resolve, deps.auth.requireCapability('catalog:write'));

  router.get('/operator/departures', controller.listOperatorDepartures);

  router.get('/operator/trains', controller.listTrains);
  router.post('/operator/trains', controller.createTrain);
  router.get('/operator/trains/:trainId', controller.getTrain);
  router.patch('/operator/trains/:trainId', controller.updateTrain);

  router.get('/operator/routes', controller.listRoutes);
  router.post('/operator/routes', controller.createRoute);
  router.get('/operator/routes/:routeId', controller.getRoute);
  router.patch('/operator/routes/:routeId', controller.updateRoute);

  router.get('/operator/schedules', controller.listSchedules);
  router.post('/operator/schedules', controller.createSchedule);
  router.patch('/operator/schedules/:scheduleId', controller.updateSchedule);

  return router;
}
