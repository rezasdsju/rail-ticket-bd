import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/errors/app-error.js';
import type { CatalogRepository } from '../../src/modules/catalog/catalog.repository.js';
import type {
  DepartureMetadataUpdate,
  DepartureRecord,
  RouteRecord,
  ScheduleRecord,
  SeatRecord,
  StationRecord,
  TrainRecord,
} from '../../src/modules/catalog/catalog.types.js';

function idSet(ids: ObjectId[]): Set<string> {
  return new Set(ids.map((id) => id.toHexString()));
}

function matchesQ(station: StationRecord, q: string): boolean {
  const needle = q.toLowerCase();
  return (
    station.name.toLowerCase().includes(needle) ||
    station.city.toLowerCase().includes(needle) ||
    station.code.toLowerCase().includes(needle)
  );
}

/**
 * In-memory CatalogRepository with the same filtering, ordering, uniqueness
 * and seat-allocation semantics as the MongoDB implementation. Used by HTTP
 * integration tests because no MongoDB server is available on the host.
 */
export class InMemoryCatalogRepository implements CatalogRepository {
  readonly stations: StationRecord[] = [];
  readonly trains: TrainRecord[] = [];
  readonly routes: RouteRecord[] = [];
  readonly schedules: ScheduleRecord[] = [];
  readonly departures: DepartureRecord[] = [];

  async listStations(q?: string): Promise<StationRecord[]> {
    return this.stations
      .filter((station) => station.active && (!q || matchesQ(station, q)))
      .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
      .slice(0, 100);
  }

  async insertStation(record: StationRecord): Promise<void> {
    if (this.stations.some((station) => station.code === record.code)) {
      throw new AppError(409, 'VALIDATION_FAILED', 'Station code already exists');
    }
    this.stations.push(record);
  }

  async findActiveStationByIdentifier(identifier: string): Promise<StationRecord | null> {
    const trimmed = identifier.trim();

    if (/^[0-9a-fA-F]{24}$/.test(trimmed)) {
      const objectId = new ObjectId(trimmed);
      const byId = this.stations.find((station) => station.active && station._id.equals(objectId));
      if (byId) {
        return byId;
      }
    }

    const byCode = this.stations.find(
      (station) => station.active && station.code === trimmed.toUpperCase(),
    );
    if (byCode) {
      return byCode;
    }

    const lower = trimmed.toLowerCase();
    return (
      this.stations.find((station) => station.active && station.name.toLowerCase() === lower) ??
      null
    );
  }

  async findActiveStationsByIds(ids: ObjectId[]): Promise<StationRecord[]> {
    const idsWanted = idSet(ids);
    return this.stations.filter(
      (station) => station.active && idsWanted.has(station._id.toHexString()),
    );
  }

  async findStationsByIds(ids: ObjectId[]): Promise<StationRecord[]> {
    const idsWanted = idSet(ids);
    return this.stations.filter((station) => idsWanted.has(station._id.toHexString()));
  }

  async listTrains(createdBy?: ObjectId): Promise<TrainRecord[]> {
    return this.trains
      .filter((train) => !createdBy || train.createdBy.equals(createdBy))
      .sort((a, b) => a.number.localeCompare(b.number));
  }

  async findTrainById(id: ObjectId): Promise<TrainRecord | null> {
    return this.trains.find((train) => train._id.equals(id)) ?? null;
  }

  async findTrainByNumber(number: string): Promise<TrainRecord | null> {
    return this.trains.find((train) => train.number === number) ?? null;
  }

  async findTrainsByIds(ids: ObjectId[]): Promise<TrainRecord[]> {
    const idsWanted = idSet(ids);
    return this.trains.filter((train) => idsWanted.has(train._id.toHexString()));
  }

  async insertTrain(record: TrainRecord): Promise<void> {
    if (this.trains.some((train) => train.number === record.number)) {
      throw new AppError(409, 'VALIDATION_FAILED', 'Train number already exists');
    }
    this.trains.push(record);
  }

  async updateTrain(
    id: ObjectId,
    update: Partial<Pick<TrainRecord, 'number' | 'name' | 'seatCapacity' | 'active' | 'updatedAt'>>,
  ): Promise<TrainRecord | null> {
    const index = this.trains.findIndex((train) => train._id.equals(id));
    if (index < 0) {
      return null;
    }
    const existing = this.trains[index];
    if (!existing) {
      return null;
    }
    if (
      update.number !== undefined &&
      this.trains.some((train) => train.number === update.number && !train._id.equals(id))
    ) {
      throw new AppError(409, 'VALIDATION_FAILED', 'Train number already exists');
    }
    const updated: TrainRecord = { ...existing, ...update };
    this.trains[index] = updated;
    return updated;
  }

  async listRoutes(createdBy?: ObjectId): Promise<RouteRecord[]> {
    return this.routes
      .filter((route) => !createdBy || route.createdBy.equals(createdBy))
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  async findRouteById(id: ObjectId): Promise<RouteRecord | null> {
    return this.routes.find((route) => route._id.equals(id)) ?? null;
  }

  async findRouteByCode(code: string): Promise<RouteRecord | null> {
    return this.routes.find((route) => route.code === code) ?? null;
  }

  async findRoutesByIds(ids: ObjectId[]): Promise<RouteRecord[]> {
    const idsWanted = idSet(ids);
    return this.routes.filter((route) => idsWanted.has(route._id.toHexString()));
  }

  async findRoutesContainingStations(
    originId: ObjectId,
    destinationId: ObjectId,
  ): Promise<RouteRecord[]> {
    return this.routes
      .filter(
        (route) =>
          route.active &&
          route.stops.some((stop) => stop.stationId.equals(originId)) &&
          route.stops.some((stop) => stop.stationId.equals(destinationId)),
      )
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  async insertRoute(record: RouteRecord): Promise<void> {
    if (this.routes.some((route) => route.code === record.code)) {
      throw new AppError(409, 'VALIDATION_FAILED', 'Route code already exists');
    }
    this.routes.push(record);
  }

  async updateRoute(
    id: ObjectId,
    update: Partial<Pick<RouteRecord, 'code' | 'name' | 'stops' | 'active' | 'updatedAt'>>,
  ): Promise<RouteRecord | null> {
    const index = this.routes.findIndex((route) => route._id.equals(id));
    if (index < 0) {
      return null;
    }
    const existing = this.routes[index];
    if (!existing) {
      return null;
    }
    if (
      update.code !== undefined &&
      this.routes.some((route) => route.code === update.code && !route._id.equals(id))
    ) {
      throw new AppError(409, 'VALIDATION_FAILED', 'Route code already exists');
    }
    const updated: RouteRecord = { ...existing, ...update };
    this.routes[index] = updated;
    return updated;
  }

  async listSchedules(createdBy?: ObjectId): Promise<ScheduleRecord[]> {
    return this.schedules
      .filter((schedule) => !createdBy || schedule.createdBy.equals(createdBy))
      .sort(
        (a, b) =>
          a.departureTimeOfDay.localeCompare(b.departureTimeOfDay) ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      );
  }

  async findScheduleById(id: ObjectId): Promise<ScheduleRecord | null> {
    return this.schedules.find((schedule) => schedule._id.equals(id)) ?? null;
  }

  async findActiveSchedulesByIds(ids: ObjectId[]): Promise<ScheduleRecord[]> {
    const idsWanted = idSet(ids);
    return this.schedules.filter(
      (schedule) => schedule.active && idsWanted.has(schedule._id.toHexString()),
    );
  }

  async listActiveSchedulesForDay(day: number): Promise<ScheduleRecord[]> {
    return this.schedules.filter(
      (schedule) => schedule.active && schedule.operatingDays.includes(day),
    );
  }

  async insertSchedule(record: ScheduleRecord): Promise<void> {
    this.schedules.push(record);
  }

  async updateSchedule(
    id: ObjectId,
    update: Partial<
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
    >,
  ): Promise<ScheduleRecord | null> {
    const index = this.schedules.findIndex((schedule) => schedule._id.equals(id));
    if (index < 0) {
      return null;
    }
    const existing = this.schedules[index];
    if (!existing) {
      return null;
    }
    const updated: ScheduleRecord = { ...existing, ...update };
    this.schedules[index] = updated;
    return updated;
  }

  async insertDepartureIfAbsent(record: DepartureRecord): Promise<void> {
    const exists = this.departures.some(
      (departure) =>
        departure.scheduleId.equals(record.scheduleId) &&
        departure.serviceDate === record.serviceDate,
    );
    if (!exists) {
      this.departures.push(record);
    }
  }

  async findDepartureById(id: ObjectId): Promise<DepartureRecord | null> {
    return this.departures.find((departure) => departure._id.equals(id)) ?? null;
  }

  async findDeparturesByRouteIdsAndDates(
    routeIds: ObjectId[],
    dates: string[],
  ): Promise<DepartureRecord[]> {
    const routeSet = idSet(routeIds);
    const dateSet = new Set(dates);
    return this.departures
      .filter(
        (departure) =>
          departure.status === 'scheduled' &&
          routeSet.has(departure.routeId.toHexString()) &&
          dateSet.has(departure.serviceDate),
      )
      .sort(
        (a, b) =>
          a.departureAt.getTime() - b.departureAt.getTime() ||
          a._id.toHexString().localeCompare(b._id.toHexString()),
      );
  }

  async findDeparturesByScheduleId(scheduleId: ObjectId): Promise<DepartureRecord[]> {
    return this.departures
      .filter((departure) => departure.scheduleId.equals(scheduleId))
      .sort((a, b) => a.serviceDate.localeCompare(b.serviceDate));
  }

  async listDeparturesForOperator(date: string, trainIds?: ObjectId[]): Promise<DepartureRecord[]> {
    if (trainIds && trainIds.length === 0) {
      return [];
    }
    const trainSet = trainIds ? idSet(trainIds) : null;
    return this.departures
      .filter(
        (departure) =>
          departure.serviceDate === date &&
          (!trainSet || trainSet.has(departure.trainId.toHexString())),
      )
      .sort(
        (a, b) =>
          a.departureAt.getTime() - b.departureAt.getTime() ||
          a._id.toHexString().localeCompare(b._id.toHexString()),
      );
  }

  async updateDepartureIfUnsold(id: ObjectId, update: DepartureMetadataUpdate): Promise<void> {
    const index = this.departures.findIndex((departure) => departure._id.equals(id));
    if (index < 0) {
      return;
    }
    const existing = this.departures[index];
    if (!existing || existing.seats.some((seat) => seat.state === 'sold')) {
      return;
    }
    this.departures[index] = { ...existing, ...update };
  }

  async hasSoldSeatForRoute(routeId: ObjectId): Promise<boolean> {
    return this.departures.some(
      (departure) =>
        departure.routeId.equals(routeId) && departure.seats.some((seat) => seat.state === 'sold'),
    );
  }

  async hasSoldSeatForSchedule(scheduleId: ObjectId): Promise<boolean> {
    return this.departures.some(
      (departure) =>
        departure.scheduleId.equals(scheduleId) &&
        departure.seats.some((seat) => seat.state === 'sold'),
    );
  }

  async getMaxAllocatedSeatsForTrain(trainId: ObjectId, now: Date): Promise<number> {
    let maxAllocated = 0;
    for (const departure of this.departures) {
      if (!departure.trainId.equals(trainId)) {
        continue;
      }
      let allocated = 0;
      for (const seat of departure.seats) {
        if (seat.state === 'sold') {
          allocated += 1;
        } else if (
          seat.state === 'held' &&
          (seat.holdExpiresAt === null || seat.holdExpiresAt.getTime() > now.getTime())
        ) {
          allocated += 1;
        }
      }
      if (allocated > maxAllocated) {
        maxAllocated = allocated;
      }
    }
    return maxAllocated;
  }

  // -------------------------------------------------------------------------
  // Test-only helpers (not part of CatalogRepository)
  // -------------------------------------------------------------------------

  findSeat(departureId: ObjectId, seatNo: number): SeatRecord {
    const departure = this.departures.find((candidate) => candidate._id.equals(departureId));
    if (!departure) {
      throw new Error(`Departure ${departureId.toHexString()} not found in test store`);
    }
    const seat = departure.seats.find((candidate) => candidate.no === seatNo);
    if (!seat) {
      throw new Error(`Seat ${seatNo} not found on departure ${departureId.toHexString()}`);
    }
    return seat;
  }

  markSeatHeld(departureId: ObjectId, seatNo: number, expiresAt: Date): void {
    const seat = this.findSeat(departureId, seatNo);
    seat.state = 'held';
    seat.holdId = new ObjectId();
    seat.holdExpiresAt = expiresAt;
    seat.bookingId = null;
    seat.soldAt = null;
  }

  markSeatSold(departureId: ObjectId, seatNo: number, soldAt: Date): void {
    const seat = this.findSeat(departureId, seatNo);
    seat.state = 'sold';
    seat.holdId = null;
    seat.holdExpiresAt = null;
    seat.bookingId = new ObjectId();
    seat.soldAt = soldAt;
  }
}
