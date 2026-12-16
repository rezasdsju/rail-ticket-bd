import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import { parseOrThrow } from '../../shared/validation.js';
import { getActor, type Actor } from '../auth/public.js';
import {
  operatorDeparturesQuerySchema,
  routePatchSchema,
  routeWriteSchema,
  schedulePatchSchema,
  scheduleWriteSchema,
  searchQuerySchema,
  stationQuerySchema,
  trainPatchSchema,
  trainWriteSchema,
} from './catalog.schemas.js';
import type { CatalogService } from './catalog.service.js';

function requireActor(res: Response): Actor {
  const actor = getActor(res);
  if (!actor) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return actor;
}

function pathParameter(req: Request, name: string): string {
  const value: unknown = req.params[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }
  return value;
}

export interface CatalogController {
  listStations: (req: Request, res: Response) => Promise<void>;
  search: (req: Request, res: Response) => Promise<void>;
  getDepartureDetail: (req: Request, res: Response) => Promise<void>;
  getSeatMap: (req: Request, res: Response) => Promise<void>;

  listTrains: (req: Request, res: Response) => Promise<void>;
  getTrain: (req: Request, res: Response) => Promise<void>;
  createTrain: (req: Request, res: Response) => Promise<void>;
  updateTrain: (req: Request, res: Response) => Promise<void>;

  listRoutes: (req: Request, res: Response) => Promise<void>;
  getRoute: (req: Request, res: Response) => Promise<void>;
  createRoute: (req: Request, res: Response) => Promise<void>;
  updateRoute: (req: Request, res: Response) => Promise<void>;

  listSchedules: (req: Request, res: Response) => Promise<void>;
  createSchedule: (req: Request, res: Response) => Promise<void>;
  updateSchedule: (req: Request, res: Response) => Promise<void>;

  listOperatorDepartures: (req: Request, res: Response) => Promise<void>;
}

export function createCatalogController(service: CatalogService): CatalogController {
  return {
    async listStations(req, res) {
      const query = parseOrThrow(stationQuerySchema, req.query);
      const stations = await service.listStations(query.q);
      res.status(200).json({ data: stations });
    },

    async search(req, res) {
      const query = parseOrThrow(searchQuerySchema, req.query);
      const result = await service.search(query);
      res.status(200).json(result);
    },

    async getDepartureDetail(req, res) {
      const detail = await service.getDepartureDetail(pathParameter(req, 'departureId'));
      res.status(200).json(detail);
    },

    async getSeatMap(req, res) {
      const seatMap = await service.getSeatMap(pathParameter(req, 'departureId'));
      res.status(200).json(seatMap);
    },

    // -------------------------------------------------------------------------
    // Operator catalog management (protected by auth.resolve + capability)
    // -------------------------------------------------------------------------

    async listTrains(_req, res) {
      const actor = requireActor(res);
      const trains = await service.listTrains(actor);
      res.status(200).json({ data: trains });
    },

    async getTrain(req, res) {
      const actor = requireActor(res);
      const train = await service.getTrain(actor, pathParameter(req, 'trainId'));
      res.status(200).json(train);
    },

    async createTrain(req, res) {
      const actor = requireActor(res);
      const input = parseOrThrow(trainWriteSchema, req.body);
      const train = await service.createTrain(actor, input);
      res.status(201).json(train);
    },

    async updateTrain(req, res) {
      const actor = requireActor(res);
      const patch = parseOrThrow(trainPatchSchema, req.body);
      const train = await service.updateTrain(actor, pathParameter(req, 'trainId'), patch);
      res.status(200).json(train);
    },

    async listRoutes(_req, res) {
      const actor = requireActor(res);
      const routes = await service.listRoutes(actor);
      res.status(200).json({ data: routes });
    },

    async getRoute(req, res) {
      const actor = requireActor(res);
      const route = await service.getRoute(actor, pathParameter(req, 'routeId'));
      res.status(200).json(route);
    },

    async createRoute(req, res) {
      const actor = requireActor(res);
      const input = parseOrThrow(routeWriteSchema, req.body);
      const route = await service.createRoute(actor, input);
      res.status(201).json(route);
    },

    async updateRoute(req, res) {
      const actor = requireActor(res);
      const patch = parseOrThrow(routePatchSchema, req.body);
      const route = await service.updateRoute(actor, pathParameter(req, 'routeId'), patch);
      res.status(200).json(route);
    },

    async listSchedules(_req, res) {
      const actor = requireActor(res);
      const schedules = await service.listSchedules(actor);
      res.status(200).json({ data: schedules });
    },

    async createSchedule(req, res) {
      const actor = requireActor(res);
      const input = parseOrThrow(scheduleWriteSchema, req.body);
      const schedule = await service.createSchedule(actor, input);
      res.status(201).json(schedule);
    },

    async updateSchedule(req, res) {
      const actor = requireActor(res);
      const patch = parseOrThrow(schedulePatchSchema, req.body);
      const schedule = await service.updateSchedule(actor, pathParameter(req, 'scheduleId'), patch);
      res.status(200).json(schedule);
    },

    async listOperatorDepartures(req, res) {
      const actor = requireActor(res);
      const query = parseOrThrow(operatorDeparturesQuerySchema, req.query);
      const result = await service.listOperatorDepartures(actor, query);
      res.status(200).json(result);
    },
  };
}
