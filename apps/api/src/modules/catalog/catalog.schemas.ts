import { z } from 'zod';
import { amountToCents } from '../../shared/money.js';
import { isValidDateString, isValidTimeOfDay } from './time.js';

const objectIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, 'must be a valid 24-character object id');

export const stationWriteSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9_-]{2,16}$/, 'must match ^[A-Z0-9_-]{2,16}$')),
  name: z.string().trim().min(1).max(120),
  city: z.string().trim().min(1).max(120),
  active: z.boolean().optional(),
});

export const stationQuerySchema = z.object({
  q: z.string().trim().min(1).max(40).optional(),
});

const fareAmountSchema = z
  .number()
  .refine(Number.isFinite, 'must be a finite number')
  .refine((value) => value >= 0, 'must be greater than or equal to 0')
  .refine((value) => amountToCents(value) !== null, 'must have at most 2 decimal places');

const operatingDaysSchema = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .refine((days) => new Set(days).size === days.length, 'must not contain duplicate days');

export const trainWriteSchema = z.object({
  number: z
    .string()
    .trim()
    .regex(/^[0-9]{1,6}$/, 'must contain 1-6 digits'),
  name: z.string().trim().min(1).max(120),
  seatCapacity: z.number().int().min(1).max(100),
  active: z.boolean().optional(),
});

export const trainPatchSchema = z
  .object({
    number: z
      .string()
      .trim()
      .regex(/^[0-9]{1,6}$/, 'must contain 1-6 digits')
      .optional(),
    name: z.string().trim().min(1).max(120).optional(),
    seatCapacity: z.number().int().min(1).max(100).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const routeStopWriteSchema = z.object({
  stationId: objectIdSchema,
  sequence: z.number().int().min(1),
  arrivalOffsetMin: z.number().int().min(0),
  departureOffsetMin: z.number().int().min(0),
  distanceKm: z.number().finite().min(0).optional(),
  // Accepted for compatibility with the shared RouteStop schema, ignored on write.
  stationName: z.string().optional(),
});

function refineStops(stops: z.infer<typeof routeStopWriteSchema>[], ctx: z.RefinementCtx): void {
  const stationIds = new Set<string>();
  let previousDeparture = 0;
  let previousDistance = 0;

  stops.forEach((stop, index) => {
    const path = ['stops', index] as const;

    if (index > 0) {
      const previous = stops[index - 1];
      if (previous && stop.sequence <= previous.sequence) {
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'sequence'],
          message: 'stop sequences must be strictly increasing',
        });
      }
    }

    if (stationIds.has(stop.stationId)) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'stationId'],
        message: 'station must not appear more than once on a route',
      });
    }
    stationIds.add(stop.stationId);

    if (stop.departureOffsetMin < stop.arrivalOffsetMin) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'departureOffsetMin'],
        message: 'departure offset must be greater than or equal to arrival offset',
      });
    }

    if (index > 0 && stop.arrivalOffsetMin < previousDeparture) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'arrivalOffsetMin'],
        message: 'stop timing must not overlap the previous stop',
      });
    }

    if (stop.distanceKm !== undefined) {
      if (index > 0 && stop.distanceKm < previousDistance) {
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'distanceKm'],
          message: 'distance must be non-decreasing along the route',
        });
      }
      previousDistance = stop.distanceKm;
    }

    previousDeparture = stop.departureOffsetMin;
  });

  const first = stops[0];
  const last = stops[stops.length - 1];
  if (first && last && last.arrivalOffsetMin <= first.departureOffsetMin) {
    ctx.addIssue({
      code: 'custom',
      path: ['stops'],
      message: 'route must have a positive travel duration',
    });
  }
}

export const routeStopsSchema = z.array(routeStopWriteSchema).min(2).superRefine(refineStops);

export const routeWriteSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_-]{2,16}$/, 'must match ^[A-Z0-9_-]{2,16}$'),
  name: z.string().trim().min(1).max(120),
  active: z.boolean().optional(),
  stops: routeStopsSchema,
});

export const routePatchSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9_-]{2,16}$/, 'must match ^[A-Z0-9_-]{2,16}$')
      .optional(),
    name: z.string().trim().min(1).max(120).optional(),
    active: z.boolean().optional(),
    stops: routeStopsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const scheduleWriteSchema = z.object({
  trainId: objectIdSchema,
  routeId: objectIdSchema,
  departureTimeOfDay: z.string().refine(isValidTimeOfDay, 'must match HH:mm in 24-hour time'),
  operatingDays: operatingDaysSchema,
  fareAmount: fareAmountSchema,
  active: z.boolean().optional(),
});

export const schedulePatchSchema = z
  .object({
    trainId: objectIdSchema.optional(),
    routeId: objectIdSchema.optional(),
    departureTimeOfDay: z
      .string()
      .refine(isValidTimeOfDay, 'must match HH:mm in 24-hour time')
      .optional(),
    operatingDays: operatingDaysSchema.optional(),
    fareAmount: fareAmountSchema.optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const searchQuerySchema = z.object({
  origin: z.string().trim().min(1, 'origin is required'),
  destination: z.string().trim().min(1, 'destination is required'),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
    .refine(isValidDateString, 'must be a valid calendar date'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const operatorDeparturesQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
    .refine(isValidDateString, 'must be a valid calendar date'),
  trainId: objectIdSchema.optional(),
});

export type StationWriteInput = z.infer<typeof stationWriteSchema>;
export type TrainWriteInput = z.infer<typeof trainWriteSchema>;
export type TrainPatchInput = z.infer<typeof trainPatchSchema>;
export type RouteWriteInput = z.infer<typeof routeWriteSchema>;
export type RoutePatchInput = z.infer<typeof routePatchSchema>;
export type RouteStopWriteInput = z.infer<typeof routeStopWriteSchema>;
export type ScheduleWriteInput = z.infer<typeof scheduleWriteSchema>;
export type SchedulePatchInput = z.infer<typeof schedulePatchSchema>;
export type SearchQueryInput = z.infer<typeof searchQuerySchema>;
export type OperatorDeparturesQueryInput = z.infer<typeof operatorDeparturesQuerySchema>;
