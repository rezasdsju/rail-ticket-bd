import { ObjectId } from 'mongodb';
import { AppError } from '../../shared/errors/app-error.js';
import { centsToDecimal128, decimal128ToAmount, amountToCents } from '../../shared/money.js';
import { validationError, type ValidationIssue } from '../../shared/validation.js';
import type { Actor } from '../auth/public.js';
import { effectiveSeatState, summarizeSeatStates, toSeatDtos } from '../inventory/public.js';
import type { CatalogRepository } from './catalog.repository.js';
import type {
  DepartureMetadataUpdate,
  DepartureRecord,
  OperatorDepartureDto,
  RouteDto,
  RouteRecord,
  RouteStopRecord,
  ScheduleDto,
  ScheduleRecord,
  SearchDepartureDto,
  SearchResponseDto,
  SeatRecord,
  StationDto,
  StationRecord,
  TrainDto,
  TrainRecord,
} from './catalog.types.js';
import { CATALOG_SCHEMA_VERSION } from './catalog.types.js';
import type {
  OperatorDeparturesQueryInput,
  RoutePatchInput,
  RouteStopWriteInput,
  RouteWriteInput,
  SchedulePatchInput,
  ScheduleWriteInput,
  SearchQueryInput,
  StationWriteInput,
  TrainPatchInput,
  TrainWriteInput,
} from './catalog.schemas.js';
import {
  addDaysToDateString,
  addMinutes,
  dateRangeInclusive,
  dayOfWeekForDate,
  dhakaServiceDateTimeToUtc,
  dhakaToday,
  formatDhakaDate,
} from './time.js';

const BOOKING_WINDOW_DAYS = 30;
const CLOSE_OF_SALES_MINUTES = 15;

interface RouteSegment {
  route: RouteRecord;
  baselineDepartureOffset: number;
  originStop: RouteStopRecord;
  destinationStop: RouteStopRecord;
}

function sortedStops(route: RouteRecord): RouteStopRecord[] {
  return [...route.stops].sort((a, b) => a.sequence - b.sequence);
}

function normalizeStopsForCompare(stops: readonly RouteStopRecord[]): unknown[] {
  return [...stops]
    .sort((a, b) => a.sequence - b.sequence)
    .map((stop) => ({
      stationId: stop.stationId.toHexString(),
      sequence: stop.sequence,
      arrivalOffsetMin: stop.arrivalOffsetMin,
      departureOffsetMin: stop.departureOffsetMin,
      distanceKm: stop.distanceKm,
    }));
}

function stationDto(record: StationRecord): StationDto {
  return {
    id: record._id.toHexString(),
    code: record.code,
    name: record.name,
    city: record.city,
  };
}

function trainDto(record: TrainRecord): TrainDto {
  return {
    id: record._id.toHexString(),
    number: record.number,
    name: record.name,
    seatCapacity: record.seatCapacity,
    active: record.active,
  };
}

function scheduleDto(record: ScheduleRecord): ScheduleDto {
  return {
    id: record._id.toHexString(),
    trainId: record.trainId.toHexString(),
    routeId: record.routeId.toHexString(),
    departureTimeOfDay: record.departureTimeOfDay,
    operatingDays: [...record.operatingDays].sort((a, b) => a - b),
    fareAmount: decimal128ToAmount(record.fareAmount),
    currency: record.currency,
    active: record.active,
  };
}

function buildSeats(capacity: number): SeatRecord[] {
  const seats: SeatRecord[] = [];
  for (let no = 1; no <= capacity; no += 1) {
    seats.push({
      no,
      label: String(no),
      state: 'available',
      holdId: null,
      holdExpiresAt: null,
      bookingId: null,
      soldAt: null,
    });
  }
  return seats;
}

export class CatalogService {
  constructor(
    private readonly repository: CatalogRepository,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  // ---------------------------------------------------------------------------
  // Stations
  // ---------------------------------------------------------------------------

  async listStations(q?: string): Promise<StationDto[]> {
    const stations = await this.repository.listStations(q);
    return stations.map(stationDto);
  }

  /** Internal helper for seeding/tests; station management endpoints are not in the catalog contract. */
  async createStation(input: StationWriteInput): Promise<StationDto> {
    const record: StationRecord = {
      _id: new ObjectId(),
      code: input.code,
      name: input.name,
      city: input.city,
      active: input.active ?? true,
      schemaVersion: CATALOG_SCHEMA_VERSION,
    };
    await this.repository.insertStation(record);
    return stationDto(record);
  }

  // ---------------------------------------------------------------------------
  // Trains & seat configurations
  // ---------------------------------------------------------------------------

  async listTrains(actor: Actor): Promise<TrainDto[]> {
    const owner = actor.role === 'operator' ? new ObjectId(actor.id) : undefined;
    const trains = await this.repository.listTrains(owner);
    return trains.map(trainDto);
  }

  async getTrain(actor: Actor, rawId: string): Promise<TrainDto> {
    const id = this.parsePathId(rawId, 'Train');
    const train = await this.repository.findTrainById(id);
    if (!train) {
      throw new AppError(404, 'NOT_FOUND', 'Train not found');
    }
    this.assertOperatorOwns(train.createdBy, actor, 'Train');
    return trainDto(train);
  }

  async createTrain(actor: Actor, input: TrainWriteInput): Promise<TrainDto> {
    const existing = await this.repository.findTrainByNumber(input.number);
    if (existing) {
      throw new AppError(409, 'VALIDATION_FAILED', 'Train number already exists', {
        field: 'number',
      });
    }

    const now = this.clock();
    const record: TrainRecord = {
      _id: new ObjectId(),
      number: input.number,
      name: input.name,
      seatCapacity: input.seatCapacity,
      active: input.active ?? true,
      createdBy: new ObjectId(actor.id),
      createdAt: now,
      updatedAt: now,
      schemaVersion: CATALOG_SCHEMA_VERSION,
    };

    await this.repository.insertTrain(record);
    return trainDto(record);
  }

  async updateTrain(actor: Actor, rawId: string, patch: TrainPatchInput): Promise<TrainDto> {
    const id = this.parsePathId(rawId, 'Train');
    const existing = await this.repository.findTrainById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Train not found');
    }
    this.assertOperatorOwns(existing.createdBy, actor, 'Train');

    if (patch.number !== undefined && patch.number !== existing.number) {
      const duplicate = await this.repository.findTrainByNumber(patch.number);
      if (duplicate && !duplicate._id.equals(existing._id)) {
        throw new AppError(409, 'VALIDATION_FAILED', 'Train number already exists', {
          field: 'number',
        });
      }
    }

    if (patch.seatCapacity !== undefined && patch.seatCapacity < existing.seatCapacity) {
      const allocated = await this.repository.getMaxAllocatedSeatsForTrain(id, this.clock());
      if (patch.seatCapacity < allocated) {
        throw new AppError(
          409,
          'CAPACITY_BELOW_ALLOCATED',
          `Seat capacity cannot be reduced below ${allocated} sold or held seats`,
          { allocatedSeats: allocated, requestedCapacity: patch.seatCapacity },
        );
      }
    }

    const update: Partial<
      Pick<TrainRecord, 'number' | 'name' | 'seatCapacity' | 'active' | 'updatedAt'>
    > = { updatedAt: this.clock() };
    if (patch.number !== undefined) update.number = patch.number;
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.seatCapacity !== undefined) update.seatCapacity = patch.seatCapacity;
    if (patch.active !== undefined) update.active = patch.active;

    const updated = await this.repository.updateTrain(id, update);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Train not found');
    }
    return trainDto(updated);
  }

  // ---------------------------------------------------------------------------
  // Routes & station sequences
  // ---------------------------------------------------------------------------

  async listRoutes(actor: Actor): Promise<RouteDto[]> {
    const owner = actor.role === 'operator' ? new ObjectId(actor.id) : undefined;
    const routes = await this.repository.listRoutes(owner);
    const stationNames = await this.loadStationNameMap(
      routes.flatMap((route) => route.stops.map((stop) => stop.stationId)),
    );
    return routes.map((route) => this.routeDto(route, stationNames));
  }

  async getRoute(actor: Actor, rawId: string): Promise<RouteDto> {
    const id = this.parsePathId(rawId, 'Route');
    const route = await this.repository.findRouteById(id);
    if (!route) {
      throw new AppError(404, 'NOT_FOUND', 'Route not found');
    }
    this.assertOperatorOwns(route.createdBy, actor, 'Route');
    const stationNames = await this.loadStationNameMap(route.stops.map((stop) => stop.stationId));
    return this.routeDto(route, stationNames);
  }

  async createRoute(actor: Actor, input: RouteWriteInput): Promise<RouteDto> {
    const existing = await this.repository.findRouteByCode(input.code);
    if (existing) {
      throw new AppError(409, 'VALIDATION_FAILED', 'Route code already exists', {
        field: 'code',
      });
    }

    const stops = await this.resolveActiveRouteStops(input.stops);
    const now = this.clock();
    const record: RouteRecord = {
      _id: new ObjectId(),
      code: input.code,
      name: input.name,
      stops,
      active: input.active ?? true,
      createdBy: new ObjectId(actor.id),
      createdAt: now,
      updatedAt: now,
      schemaVersion: CATALOG_SCHEMA_VERSION,
    };

    await this.repository.insertRoute(record);
    const stationNames = await this.loadStationNameMap(record.stops.map((stop) => stop.stationId));
    return this.routeDto(record, stationNames);
  }

  async updateRoute(actor: Actor, rawId: string, patch: RoutePatchInput): Promise<RouteDto> {
    const id = this.parsePathId(rawId, 'Route');
    const existing = await this.repository.findRouteById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Route not found');
    }
    this.assertOperatorOwns(existing.createdBy, actor, 'Route');

    const nextCode = patch.code ?? existing.code;
    if (nextCode !== existing.code) {
      const duplicate = await this.repository.findRouteByCode(nextCode);
      if (duplicate && !duplicate._id.equals(existing._id)) {
        throw new AppError(409, 'VALIDATION_FAILED', 'Route code already exists', {
          field: 'code',
        });
      }
    }

    const nextStops =
      patch.stops !== undefined ? await this.resolveActiveRouteStops(patch.stops) : existing.stops;

    const nonActiveChanged =
      nextCode !== existing.code ||
      (patch.name !== undefined && patch.name !== existing.name) ||
      (patch.stops !== undefined &&
        JSON.stringify(normalizeStopsForCompare(nextStops)) !==
          JSON.stringify(normalizeStopsForCompare(existing.stops)));

    if (nonActiveChanged && (await this.repository.hasSoldSeatForRoute(id))) {
      throw new AppError(
        409,
        'RECORD_FROZEN',
        'Route cannot be changed because a departure using it has sold seats',
      );
    }

    const update: Partial<Pick<RouteRecord, 'code' | 'name' | 'stops' | 'active' | 'updatedAt'>> = {
      updatedAt: this.clock(),
    };
    if (patch.code !== undefined) update.code = patch.code;
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.stops !== undefined) update.stops = nextStops;
    if (patch.active !== undefined) update.active = patch.active;

    const updated = await this.repository.updateRoute(id, update);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Route not found');
    }
    const stationNames = await this.loadStationNameMap(updated.stops.map((stop) => stop.stationId));
    return this.routeDto(updated, stationNames);
  }

  // ---------------------------------------------------------------------------
  // Schedules & departure materialisation
  // ---------------------------------------------------------------------------

  async listSchedules(actor: Actor): Promise<ScheduleDto[]> {
    const owner = actor.role === 'operator' ? new ObjectId(actor.id) : undefined;
    const schedules = await this.repository.listSchedules(owner);
    return schedules.map(scheduleDto);
  }

  async createSchedule(actor: Actor, input: ScheduleWriteInput): Promise<ScheduleDto> {
    const trainId = new ObjectId(input.trainId);
    const routeId = new ObjectId(input.routeId);
    const { train, route } = await this.validateScheduleReferences(actor, trainId, routeId, true);

    if (route.stops.length < 2) {
      throw validationError('Invalid schedule', [
        { path: 'routeId', message: 'Route must contain at least two stops' },
      ]);
    }

    const now = this.clock();
    const fareCents = amountToCents(input.fareAmount);
    if (fareCents === null) {
      throw validationError('Invalid schedule', [
        { path: 'fareAmount', message: 'Fare must have at most 2 decimal places' },
      ]);
    }

    const record: ScheduleRecord = {
      _id: new ObjectId(),
      trainId,
      routeId,
      departureTimeOfDay: input.departureTimeOfDay,
      operatingDays: [...new Set(input.operatingDays)].sort((a, b) => a - b),
      fareAmount: centsToDecimal128(fareCents),
      currency: 'BDT',
      active: input.active ?? true,
      validFrom: null,
      validTo: null,
      createdBy: new ObjectId(actor.id),
      createdAt: now,
      updatedAt: now,
      schemaVersion: CATALOG_SCHEMA_VERSION,
    };

    await this.repository.insertSchedule(record);
    if (record.active) {
      await this.materializeScheduleWindow(record, train, route, now);
    }
    return scheduleDto(record);
  }

  async updateSchedule(
    actor: Actor,
    rawId: string,
    patch: SchedulePatchInput,
  ): Promise<ScheduleDto> {
    const id = this.parsePathId(rawId, 'Schedule');
    const existing = await this.repository.findScheduleById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Schedule not found');
    }
    this.assertOperatorOwns(existing.createdBy, actor, 'Schedule');

    const nextTrainId = patch.trainId ? new ObjectId(patch.trainId) : existing.trainId;
    const nextRouteId = patch.routeId ? new ObjectId(patch.routeId) : existing.routeId;
    const trainChanged = !nextTrainId.equals(existing.trainId);
    const routeChanged = !nextRouteId.equals(existing.routeId);

    const { train, route } = await this.validateScheduleReferences(
      actor,
      nextTrainId,
      nextRouteId,
      trainChanged || routeChanged,
    );
    if (route.stops.length < 2) {
      throw validationError('Invalid schedule', [
        { path: 'routeId', message: 'Route must contain at least two stops' },
      ]);
    }

    const nextDepartureTime = patch.departureTimeOfDay ?? existing.departureTimeOfDay;
    const nextDays =
      patch.operatingDays !== undefined
        ? [...new Set(patch.operatingDays)].sort((a, b) => a - b)
        : existing.operatingDays;
    const fairCents = patch.fareAmount !== undefined ? amountToCents(patch.fareAmount) : undefined;
    if (fairCents === null) {
      throw validationError('Invalid schedule', [
        { path: 'fareAmount', message: 'Fare must have at most 2 decimal places' },
      ]);
    }
    const nextFare = fairCents !== undefined ? centsToDecimal128(fairCents) : existing.fareAmount;
    const fareChanged = decimal128ToAmount(nextFare) !== decimal128ToAmount(existing.fareAmount);

    const nonActiveChanged =
      trainChanged ||
      routeChanged ||
      nextDepartureTime !== existing.departureTimeOfDay ||
      JSON.stringify(nextDays) !==
        JSON.stringify([...existing.operatingDays].sort((a, b) => a - b)) ||
      fareChanged;

    if (nonActiveChanged && (await this.repository.hasSoldSeatForSchedule(id))) {
      throw new AppError(
        409,
        'RECORD_FROZEN',
        'Schedule timing, route, train and fare are frozen once any departure has sold seats',
      );
    }

    const update: Partial<
      Pick<
        ScheduleRecord,
        | 'trainId'
        | 'routeId'
        | 'departureTimeOfDay'
        | 'operatingDays'
        | 'fareAmount'
        | 'active'
        | 'updatedAt'
      >
    > = { updatedAt: this.clock() };
    if (trainChanged) update.trainId = nextTrainId;
    if (routeChanged) update.routeId = nextRouteId;
    if (nextDepartureTime !== existing.departureTimeOfDay) {
      update.departureTimeOfDay = nextDepartureTime;
    }
    if (
      JSON.stringify(nextDays) !== JSON.stringify([...existing.operatingDays].sort((a, b) => a - b))
    ) {
      update.operatingDays = nextDays;
    }
    if (fareChanged) update.fareAmount = nextFare;
    if (patch.active !== undefined) update.active = patch.active;

    const updated = await this.repository.updateSchedule(id, update);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Schedule not found');
    }

    const materializationFieldsChanged =
      trainChanged ||
      routeChanged ||
      nextDepartureTime !== existing.departureTimeOfDay ||
      JSON.stringify(nextDays) !==
        JSON.stringify([...existing.operatingDays].sort((a, b) => a - b)) ||
      fareChanged ||
      updated.active !== existing.active;

    if (materializationFieldsChanged) {
      await this.syncScheduleDepartures(updated, train, route, this.clock());
    }

    return scheduleDto(updated);
  }

  // ---------------------------------------------------------------------------
  // Search & journey-specific availability
  // ---------------------------------------------------------------------------

  async search(query: SearchQueryInput): Promise<SearchResponseDto> {
    const now = this.clock();
    const windowFrom = dhakaToday(now);
    const windowTo = addDaysToDateString(windowFrom, BOOKING_WINDOW_DAYS);

    if (query.date < windowFrom || query.date > windowTo) {
      throw new AppError(
        422,
        'OUTSIDE_BOOKING_WINDOW',
        `Date must be between ${windowFrom} and ${windowTo}`,
        { window: { from: windowFrom, to: windowTo } },
      );
    }

    const origin = await this.resolveActiveStation(query.origin, 'origin');
    const destination = await this.resolveActiveStation(query.destination, 'destination');

    if (origin._id.equals(destination._id)) {
      throw validationError('Origin and destination must be different', [
        { path: 'destination', message: 'must be different from origin' },
      ]);
    }

    await this.materializeDate(query.date, now);

    const routes = await this.repository.findRoutesContainingStations(origin._id, destination._id);
    const segments = new Map<string, RouteSegment>();

    for (const route of routes) {
      if (!route.active) {
        continue;
      }
      const stops = sortedStops(route);
      const originIndex = stops.findIndex((stop) => stop.stationId.equals(origin._id));
      const destinationIndex = stops.findIndex((stop) => stop.stationId.equals(destination._id));
      const firstStop = stops[0];
      const originStop = stops[originIndex];
      const destinationStop = stops[destinationIndex];
      if (
        originIndex < 0 ||
        destinationIndex < 0 ||
        originIndex >= destinationIndex ||
        !firstStop ||
        !originStop ||
        !destinationStop
      ) {
        continue;
      }
      segments.set(route._id.toHexString(), {
        route,
        baselineDepartureOffset: firstStop.departureOffsetMin,
        originStop,
        destinationStop,
      });
    }

    const paginationBase = { page: query.page, limit: query.limit };
    if (segments.size === 0) {
      return {
        data: [],
        pagination: { ...paginationBase, total: 0, hasMore: false },
        window: { from: windowFrom, to: windowTo },
      };
    }

    const dates = [
      query.date,
      addDaysToDateString(query.date, -1),
      addDaysToDateString(query.date, -2),
    ];
    const routeIds = [...segments.values()].map((segment) => segment.route._id);
    const departures = await this.repository.findDeparturesByRouteIdsAndDates(routeIds, dates);

    const scheduleIds = this.uniqueIds(departures.map((departure) => departure.scheduleId));
    const trainIds = this.uniqueIds(departures.map((departure) => departure.trainId));
    const [activeSchedules, trains] = await Promise.all([
      this.repository.findActiveSchedulesByIds(scheduleIds),
      this.repository.findTrainsByIds(trainIds),
    ]);
    const scheduleMap = new Map(
      activeSchedules
        .filter((schedule) => schedule.active)
        .map((schedule) => [schedule._id.toHexString(), schedule]),
    );
    const trainMap = new Map(
      trains.filter((train) => train.active).map((train) => [train._id.toHexString(), train]),
    );

    const results: SearchDepartureDto[] = [];

    for (const departure of departures) {
      if (departure.status !== 'scheduled') {
        continue;
      }
      const segment = segments.get(departure.routeId.toHexString());
      const schedule = scheduleMap.get(departure.scheduleId.toHexString());
      const train = trainMap.get(departure.trainId.toHexString());
      if (!segment || !schedule || !train) {
        continue;
      }
      if (!schedule.operatingDays.includes(dayOfWeekForDate(departure.serviceDate))) {
        continue;
      }

      const originDepartureAt = addMinutes(
        departure.departureAt,
        segment.originStop.departureOffsetMin - segment.baselineDepartureOffset,
      );
      const destinationArrivalAt = addMinutes(
        departure.departureAt,
        segment.destinationStop.arrivalOffsetMin - segment.baselineDepartureOffset,
      );

      if (formatDhakaDate(originDepartureAt) !== query.date) {
        continue;
      }
      if (originDepartureAt.getTime() <= now.getTime()) {
        continue;
      }

      const durationMin = Math.round(
        (destinationArrivalAt.getTime() - originDepartureAt.getTime()) / 60_000,
      );
      if (durationMin < 0) {
        continue;
      }

      results.push({
        id: departure._id.toHexString(),
        trainName: departure.trainName,
        trainNumber: departure.trainNumber,
        origin: origin.name,
        destination: destination.name,
        departureAt: originDepartureAt.toISOString(),
        arrivalAt: destinationArrivalAt.toISOString(),
        durationMin,
        fareAmount: decimal128ToAmount(departure.fareAmount),
        currency: departure.currency,
        seatsAvailable: summarizeSeatStates(departure.seats, now).available,
      });
    }

    results.sort((a, b) => {
      const timeDiff = Date.parse(a.departureAt) - Date.parse(b.departureAt);
      return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
    });

    const total = results.length;
    const offset = (query.page - 1) * query.limit;
    const pageData = results.slice(offset, offset + query.limit);

    return {
      data: pageData,
      pagination: {
        ...paginationBase,
        total,
        hasMore: query.page * query.limit < total,
      },
      window: { from: windowFrom, to: windowTo },
    };
  }

  async getDepartureDetail(rawDepartureId: string): Promise<Record<string, unknown>> {
    const id = this.parsePathId(rawDepartureId, 'Departure');
    const departure = await this.repository.findDepartureById(id);
    if (!departure) {
      throw new AppError(404, 'NOT_FOUND', 'Departure not found');
    }

    const route = await this.repository.findRouteById(departure.routeId);
    if (!route) {
      throw new AppError(404, 'NOT_FOUND', 'Departure not found');
    }

    const stops = sortedStops(route);
    const firstStop = stops[0];
    const lastStop = stops[stops.length - 1];
    if (!firstStop || !lastStop) {
      throw new AppError(404, 'NOT_FOUND', 'Departure not found');
    }

    const stations = await this.repository.findStationsByIds([
      firstStop.stationId,
      lastStop.stationId,
    ]);
    const stationMap = new Map(stations.map((station) => [station._id.toHexString(), station]));
    const originName =
      stationMap.get(firstStop.stationId.toHexString())?.name ?? firstStop.stationId.toHexString();
    const destinationName =
      stationMap.get(lastStop.stationId.toHexString())?.name ?? lastStop.stationId.toHexString();

    const now = this.clock();
    const seats = toSeatDtos(departure.seats, now);
    const durationMin = Math.max(
      0,
      Math.round((departure.arrivalAt.getTime() - departure.departureAt.getTime()) / 60_000),
    );

    return {
      id: departure._id.toHexString(),
      trainName: departure.trainName,
      trainNumber: departure.trainNumber,
      origin: originName,
      destination: destinationName,
      departureAt: departure.departureAt.toISOString(),
      arrivalAt: departure.arrivalAt.toISOString(),
      durationMin,
      fareAmount: decimal128ToAmount(departure.fareAmount),
      currency: departure.currency,
      seatsAvailable: summarizeSeatStates(departure.seats, now).available,
      seats,
      bookingClosesAt: new Date(
        departure.departureAt.getTime() - CLOSE_OF_SALES_MINUTES * 60_000,
      ).toISOString(),
    };
  }

  async getSeatMap(rawDepartureId: string): Promise<{
    departureId: string;
    seats: ReturnType<typeof toSeatDtos>;
    availableCount: number;
    fetchedAt: string;
  }> {
    const id = this.parsePathId(rawDepartureId, 'Departure');
    const departure = await this.repository.findDepartureById(id);
    if (!departure) {
      throw new AppError(404, 'NOT_FOUND', 'Departure not found');
    }

    const now = this.clock();
    const seats = toSeatDtos(departure.seats, now);
    return {
      departureId: departure._id.toHexString(),
      seats,
      availableCount: summarizeSeatStates(departure.seats, now).available,
      fetchedAt: now.toISOString(),
    };
  }

  async listOperatorDepartures(
    actor: Actor,
    query: OperatorDeparturesQueryInput,
  ): Promise<{ data: OperatorDepartureDto[] }> {
    const now = this.clock();
    const today = dhakaToday(now);
    const windowEnd = addDaysToDateString(today, BOOKING_WINDOW_DAYS);
    if (query.date >= today && query.date <= windowEnd) {
      await this.materializeDate(query.date, now);
    }

    let departures: DepartureRecord[];

    if (actor.role === 'operator') {
      const owned = await this.repository.listTrains(new ObjectId(actor.id));
      const ownedIds = owned.map((train) => train._id);
      let filterIds = ownedIds;
      if (query.trainId) {
        const requestedId = new ObjectId(query.trainId);
        if (!ownedIds.some((id) => id.equals(requestedId))) {
          return { data: [] };
        }
        filterIds = [requestedId];
      }
      departures = await this.repository.listDeparturesForOperator(query.date, filterIds);
    } else {
      const filterIds = query.trainId ? [new ObjectId(query.trainId)] : undefined;
      departures = await this.repository.listDeparturesForOperator(query.date, filterIds);
    }

    const data: OperatorDepartureDto[] = departures.map((departure) => {
      const counts = summarizeSeatStates(departure.seats, now);
      return {
        id: departure._id.toHexString(),
        trainName: departure.trainName,
        departureAt: departure.departureAt.toISOString(),
        fareAmount: decimal128ToAmount(departure.fareAmount),
        sold: counts.sold,
        held: counts.held,
        available: counts.available,
        status: departure.status,
      };
    });

    return { data };
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private parsePathId(rawId: string, label: string): ObjectId {
    if (!/^[0-9a-fA-F]{24}$/.test(rawId)) {
      throw new AppError(404, 'NOT_FOUND', `${label} not found`);
    }
    return new ObjectId(rawId);
  }

  private assertOperatorOwns(createdBy: ObjectId, actor: Actor, label: string): void {
    if (actor.role === 'operator' && !createdBy.equals(new ObjectId(actor.id))) {
      // AR-18: missing or not owned both return 404 to avoid existence leaks.
      throw new AppError(404, 'NOT_FOUND', `${label} not found`);
    }
  }

  private async loadStationNameMap(stationIds: ObjectId[]): Promise<Map<string, string>> {
    const stations = await this.repository.findStationsByIds(this.uniqueIds(stationIds));
    return new Map(stations.map((station) => [station._id.toHexString(), station.name]));
  }

  private routeDto(route: RouteRecord, stationNames: Map<string, string>): RouteDto {
    return {
      id: route._id.toHexString(),
      code: route.code,
      name: route.name,
      active: route.active,
      stops: sortedStops(route).map((stop) => ({
        stationId: stop.stationId.toHexString(),
        stationName: stationNames.get(stop.stationId.toHexString()) ?? '',
        sequence: stop.sequence,
        arrivalOffsetMin: stop.arrivalOffsetMin,
        departureOffsetMin: stop.departureOffsetMin,
        distanceKm: stop.distanceKm,
      })),
    };
  }

  private async resolveActiveRouteStops(stops: RouteStopWriteInput[]): Promise<RouteStopRecord[]> {
    const uniqueIds = this.uniqueIds(stops.map((stop) => new ObjectId(stop.stationId)));
    const activeStations = await this.repository.findActiveStationsByIds(uniqueIds);
    const activeIds = new Set(activeStations.map((station) => station._id.toHexString()));

    const issues: ValidationIssue[] = [];
    stops.forEach((stop, index) => {
      const normalized = new ObjectId(stop.stationId).toHexString();
      if (!activeIds.has(normalized)) {
        issues.push({
          path: `stops.${index}.stationId`,
          message: 'station does not exist or is inactive',
        });
      }
    });

    if (issues.length > 0) {
      throw validationError('Route references unknown or inactive stations', issues);
    }

    return stops.map((stop) => ({
      stationId: new ObjectId(stop.stationId),
      sequence: stop.sequence,
      arrivalOffsetMin: stop.arrivalOffsetMin,
      departureOffsetMin: stop.departureOffsetMin,
      distanceKm: stop.distanceKm ?? 0,
    }));
  }

  private async validateScheduleReferences(
    actor: Actor,
    trainId: ObjectId,
    routeId: ObjectId,
    requireActive: boolean,
  ): Promise<{ train: TrainRecord; route: RouteRecord }> {
    const [train, route] = await Promise.all([
      this.repository.findTrainById(trainId),
      this.repository.findRouteById(routeId),
    ]);
    const operatorId = actor.role === 'operator' ? new ObjectId(actor.id) : null;
    const issues: ValidationIssue[] = [];

    if (!train || (operatorId && !train.createdBy.equals(operatorId))) {
      issues.push({ path: 'trainId', message: 'Train does not exist or is not available' });
    } else if (requireActive && !train.active) {
      issues.push({ path: 'trainId', message: 'Train must be active' });
    }

    if (!route || (operatorId && !route.createdBy.equals(operatorId))) {
      issues.push({ path: 'routeId', message: 'Route does not exist or is not available' });
    } else {
      if (requireActive && !route.active) {
        issues.push({ path: 'routeId', message: 'Route must be active' });
      }
      if (route.stops.length < 2) {
        issues.push({ path: 'routeId', message: 'Route must contain at least two stops' });
      }
    }

    if (issues.length > 0 || !train || !route) {
      throw validationError('Invalid schedule references', issues);
    }

    return { train, route };
  }

  private async resolveActiveStation(identifier: string, field: string): Promise<StationRecord> {
    const station = await this.repository.findActiveStationByIdentifier(identifier);
    if (!station) {
      throw validationError('Unknown station', [
        { path: field, message: 'unknown or inactive station' },
      ]);
    }
    return station;
  }

  private uniqueIds(ids: ObjectId[]): ObjectId[] {
    const seen = new Map<string, ObjectId>();
    for (const id of ids) {
      seen.set(id.toHexString(), id);
    }
    return [...seen.values()];
  }

  private buildDeparture(
    schedule: ScheduleRecord,
    train: TrainRecord,
    route: RouteRecord,
    serviceDate: string,
    now: Date,
  ): DepartureRecord {
    const stops = sortedStops(route);
    const firstStop = stops[0];
    const lastStop = stops[stops.length - 1];
    if (!firstStop || !lastStop) {
      throw new Error('Cannot materialise departure for a route without stops');
    }

    const departureAt = dhakaServiceDateTimeToUtc(serviceDate, schedule.departureTimeOfDay);
    const travelMinutes = lastStop.arrivalOffsetMin - firstStop.departureOffsetMin;
    const arrivalAt = addMinutes(departureAt, travelMinutes);

    return {
      _id: new ObjectId(),
      scheduleId: schedule._id,
      trainId: schedule.trainId,
      routeId: schedule.routeId,
      serviceDate,
      departureAt,
      arrivalAt,
      fareAmount: schedule.fareAmount,
      currency: schedule.currency,
      trainName: train.name,
      trainNumber: train.number,
      status: 'scheduled',
      seats: buildSeats(train.seatCapacity),
      inventoryVersion: 0,
      createdAt: now,
      updatedAt: now,
      schemaVersion: CATALOG_SCHEMA_VERSION,
    };
  }

  private async materializeScheduleWindow(
    schedule: ScheduleRecord,
    train: TrainRecord,
    route: RouteRecord,
    now: Date,
  ): Promise<void> {
    const from = dhakaToday(now);
    const to = addDaysToDateString(from, BOOKING_WINDOW_DAYS);
    for (const serviceDate of dateRangeInclusive(from, to)) {
      if (!schedule.operatingDays.includes(dayOfWeekForDate(serviceDate))) {
        continue;
      }
      await this.repository.insertDepartureIfAbsent(
        this.buildDeparture(schedule, train, route, serviceDate, now),
      );
    }
  }

  private async materializeDate(date: string, now: Date): Promise<void> {
    const day = dayOfWeekForDate(date);
    const schedules = await this.repository.listActiveSchedulesForDay(day);
    if (schedules.length === 0) {
      return;
    }

    const trainIds = this.uniqueIds(schedules.map((schedule) => schedule.trainId));
    const routeIds = this.uniqueIds(schedules.map((schedule) => schedule.routeId));
    const [trains, routes] = await Promise.all([
      this.repository.findTrainsByIds(trainIds),
      this.repository.findRoutesByIds(routeIds),
    ]);
    const trainMap = new Map(trains.map((train) => [train._id.toHexString(), train]));
    const routeMap = new Map(routes.map((route) => [route._id.toHexString(), route]));

    for (const schedule of schedules) {
      if (!schedule.active || !schedule.operatingDays.includes(day)) {
        continue;
      }
      const train = trainMap.get(schedule.trainId.toHexString());
      const route = routeMap.get(schedule.routeId.toHexString());
      if (!train || !route || !train.active || !route.active || route.stops.length < 2) {
        continue;
      }
      await this.repository.insertDepartureIfAbsent(
        this.buildDeparture(schedule, train, route, date, now),
      );
    }
  }

  private async syncScheduleDepartures(
    schedule: ScheduleRecord,
    train: TrainRecord,
    route: RouteRecord,
    now: Date,
  ): Promise<void> {
    const today = dhakaToday(now);
    const existing = await this.repository.findDeparturesByScheduleId(schedule._id);
    const stops = sortedStops(route);
    const firstStop = stops[0];
    const lastStop = stops[stops.length - 1];
    if (!firstStop || !lastStop) {
      return;
    }

    for (const departure of existing) {
      if (departure.serviceDate < today) {
        continue;
      }
      const departureAt = dhakaServiceDateTimeToUtc(
        departure.serviceDate,
        schedule.departureTimeOfDay,
      );
      const arrivalAt = addMinutes(
        departureAt,
        lastStop.arrivalOffsetMin - firstStop.departureOffsetMin,
      );
      const update: DepartureMetadataUpdate = {
        trainId: schedule.trainId,
        trainName: train.name,
        trainNumber: train.number,
        routeId: schedule.routeId,
        departureAt,
        arrivalAt,
        fareAmount: schedule.fareAmount,
        currency: schedule.currency,
        updatedAt: now,
      };

      const hasActiveHeldSeat = departure.seats.some(
        (seat) => effectiveSeatState(seat, now) === 'held' && seat.holdId !== null,
      );
      if (!hasActiveHeldSeat && departure.seats.length !== train.seatCapacity) {
        update.seats = buildSeats(train.seatCapacity);
      }

      await this.repository.updateDepartureIfUnsold(departure._id, update);
    }

    if (schedule.active) {
      await this.materializeScheduleWindow(schedule, train, route, now);
    }
  }
}
