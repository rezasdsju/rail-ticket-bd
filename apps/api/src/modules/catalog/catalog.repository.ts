import { ObjectId, type Collection, type Db, type Filter, type UpdateFilter } from 'mongodb';
import { getMongoDb } from '../../db/mongo.js';
import { AppError } from '../../shared/errors/app-error.js';
import { ensureCatalogIndexes } from './catalog.indexes.js';
import type {
  DepartureMetadataUpdate,
  DepartureRecord,
  RouteRecord,
  ScheduleRecord,
  StationRecord,
  TrainRecord,
} from './catalog.types.js';

export interface CatalogRepository {
  listStations(q?: string): Promise<StationRecord[]>;
  insertStation(record: StationRecord): Promise<void>;
  findActiveStationByIdentifier(identifier: string): Promise<StationRecord | null>;
  findActiveStationsByIds(ids: ObjectId[]): Promise<StationRecord[]>;
  findStationsByIds(ids: ObjectId[]): Promise<StationRecord[]>;

  listTrains(createdBy?: ObjectId): Promise<TrainRecord[]>;
  findTrainById(id: ObjectId): Promise<TrainRecord | null>;
  findTrainByNumber(number: string): Promise<TrainRecord | null>;
  findTrainsByIds(ids: ObjectId[]): Promise<TrainRecord[]>;
  insertTrain(record: TrainRecord): Promise<void>;
  updateTrain(
    id: ObjectId,
    update: Partial<Pick<TrainRecord, 'number' | 'name' | 'seatCapacity' | 'active' | 'updatedAt'>>,
  ): Promise<TrainRecord | null>;

  listRoutes(createdBy?: ObjectId): Promise<RouteRecord[]>;
  findRouteById(id: ObjectId): Promise<RouteRecord | null>;
  findRouteByCode(code: string): Promise<RouteRecord | null>;
  findRoutesByIds(ids: ObjectId[]): Promise<RouteRecord[]>;
  findRoutesContainingStations(originId: ObjectId, destinationId: ObjectId): Promise<RouteRecord[]>;
  insertRoute(record: RouteRecord): Promise<void>;
  updateRoute(
    id: ObjectId,
    update: Partial<Pick<RouteRecord, 'code' | 'name' | 'stops' | 'active' | 'updatedAt'>>,
  ): Promise<RouteRecord | null>;

  listSchedules(createdBy?: ObjectId): Promise<ScheduleRecord[]>;
  findScheduleById(id: ObjectId): Promise<ScheduleRecord | null>;
  findActiveSchedulesByIds(ids: ObjectId[]): Promise<ScheduleRecord[]>;
  listActiveSchedulesForDay(day: number): Promise<ScheduleRecord[]>;
  insertSchedule(record: ScheduleRecord): Promise<void>;
  updateSchedule(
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
  ): Promise<ScheduleRecord | null>;

  insertDepartureIfAbsent(record: DepartureRecord): Promise<void>;
  findDepartureById(id: ObjectId): Promise<DepartureRecord | null>;
  findDeparturesByRouteIdsAndDates(
    routeIds: ObjectId[],
    dates: string[],
  ): Promise<DepartureRecord[]>;
  findDeparturesByScheduleId(scheduleId: ObjectId): Promise<DepartureRecord[]>;
  listDeparturesForOperator(date: string, trainIds?: ObjectId[]): Promise<DepartureRecord[]>;
  updateDepartureIfUnsold(id: ObjectId, update: DepartureMetadataUpdate): Promise<void>;
  hasSoldSeatForRoute(routeId: ObjectId): Promise<boolean>;
  hasSoldSeatForSchedule(scheduleId: ObjectId): Promise<boolean>;
  getMaxAllocatedSeatsForTrain(trainId: ObjectId, now: Date): Promise<number>;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertObjectId(identifier: string): ObjectId | null {
  if (!/^[0-9a-fA-F]{24}$/.test(identifier)) {
    return null;
  }
  return new ObjectId(identifier);
}

export class MongoCatalogRepository implements CatalogRepository {
  private indexesReady: Promise<void> | null = null;

  private async db(): Promise<Db> {
    const database = await getMongoDb();
    if (!this.indexesReady) {
      this.indexesReady = ensureCatalogIndexes(database).catch((error: unknown) => {
        this.indexesReady = null;
        throw error;
      });
    }
    await this.indexesReady;
    return database;
  }

  private async collection<T extends object>(name: string): Promise<Collection<T>> {
    const database = await this.db();
    return database.collection<T>(name);
  }

  async listStations(q?: string): Promise<StationRecord[]> {
    const collection = await this.collection<StationRecord>('stations');
    const filter: Filter<StationRecord> = { active: true };

    if (q) {
      const escaped = escapeRegExp(q);
      filter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { city: { $regex: escaped, $options: 'i' } },
        { code: { $regex: escaped, $options: 'i' } },
      ];
    }

    return collection.find(filter).sort({ name: 1, code: 1 }).limit(100).toArray();
  }

  async insertStation(record: StationRecord): Promise<void> {
    const collection = await this.collection<StationRecord>('stations');
    try {
      await collection.insertOne(record);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(409, 'VALIDATION_FAILED', 'Station code already exists');
      }
      throw error;
    }
  }

  async findActiveStationByIdentifier(identifier: string): Promise<StationRecord | null> {
    const collection = await this.collection<StationRecord>('stations');
    const trimmed = identifier.trim();
    const objectId = assertObjectId(trimmed);

    if (objectId) {
      const byId = await collection.findOne({ _id: objectId, active: true });
      if (byId) {
        return byId;
      }
    }

    const byCode = await collection.findOne({ code: trimmed.toUpperCase(), active: true });
    if (byCode) {
      return byCode;
    }

    const byName = await collection.findOne({
      name: { $regex: `^${escapeRegExp(trimmed)}$`, $options: 'i' },
      active: true,
    });
    return byName;
  }

  async findActiveStationsByIds(ids: ObjectId[]): Promise<StationRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const collection = await this.collection<StationRecord>('stations');
    return collection.find({ _id: { $in: ids }, active: true }).toArray();
  }

  async findStationsByIds(ids: ObjectId[]): Promise<StationRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const collection = await this.collection<StationRecord>('stations');
    return collection.find({ _id: { $in: ids } }).toArray();
  }

  async listTrains(createdBy?: ObjectId): Promise<TrainRecord[]> {
    const collection = await this.collection<TrainRecord>('trains');
    const filter: Filter<TrainRecord> = createdBy ? { createdBy } : {};
    return collection.find(filter).sort({ number: 1 }).toArray();
  }

  async findTrainById(id: ObjectId): Promise<TrainRecord | null> {
    const collection = await this.collection<TrainRecord>('trains');
    return collection.findOne({ _id: id });
  }

  async findTrainByNumber(number: string): Promise<TrainRecord | null> {
    const collection = await this.collection<TrainRecord>('trains');
    return collection.findOne({ number });
  }

  async findTrainsByIds(ids: ObjectId[]): Promise<TrainRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const collection = await this.collection<TrainRecord>('trains');
    return collection.find({ _id: { $in: ids } }).toArray();
  }

  async insertTrain(record: TrainRecord): Promise<void> {
    const collection = await this.collection<TrainRecord>('trains');
    try {
      await collection.insertOne(record);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(409, 'VALIDATION_FAILED', 'Train number already exists');
      }
      throw error;
    }
  }

  async updateTrain(
    id: ObjectId,
    update: Partial<Pick<TrainRecord, 'number' | 'name' | 'seatCapacity' | 'active' | 'updatedAt'>>,
  ): Promise<TrainRecord | null> {
    const collection = await this.collection<TrainRecord>('trains');
    try {
      return await collection.findOneAndUpdate(
        { _id: id },
        { $set: update },
        { returnDocument: 'after' },
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(409, 'VALIDATION_FAILED', 'Train number already exists');
      }
      throw error;
    }
  }

  async listRoutes(createdBy?: ObjectId): Promise<RouteRecord[]> {
    const collection = await this.collection<RouteRecord>('routes');
    const filter: Filter<RouteRecord> = createdBy ? { createdBy } : {};
    return collection.find(filter).sort({ code: 1 }).toArray();
  }

  async findRouteById(id: ObjectId): Promise<RouteRecord | null> {
    const collection = await this.collection<RouteRecord>('routes');
    return collection.findOne({ _id: id });
  }

  async findRouteByCode(code: string): Promise<RouteRecord | null> {
    const collection = await this.collection<RouteRecord>('routes');
    return collection.findOne({ code });
  }

  async findRoutesByIds(ids: ObjectId[]): Promise<RouteRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const collection = await this.collection<RouteRecord>('routes');
    return collection.find({ _id: { $in: ids } }).toArray();
  }

  async findRoutesContainingStations(
    originId: ObjectId,
    destinationId: ObjectId,
  ): Promise<RouteRecord[]> {
    const collection = await this.collection<RouteRecord>('routes');
    const filter = {
      active: true,
      'stops.stationId': { $all: [originId, destinationId] },
    } as Filter<RouteRecord>;
    return collection.find(filter).sort({ code: 1 }).toArray();
  }

  async insertRoute(record: RouteRecord): Promise<void> {
    const collection = await this.collection<RouteRecord>('routes');
    try {
      await collection.insertOne(record);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(409, 'VALIDATION_FAILED', 'Route code already exists');
      }
      throw error;
    }
  }

  async updateRoute(
    id: ObjectId,
    update: Partial<Pick<RouteRecord, 'code' | 'name' | 'stops' | 'active' | 'updatedAt'>>,
  ): Promise<RouteRecord | null> {
    const collection = await this.collection<RouteRecord>('routes');
    try {
      return await collection.findOneAndUpdate(
        { _id: id },
        { $set: update },
        { returnDocument: 'after' },
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(409, 'VALIDATION_FAILED', 'Route code already exists');
      }
      throw error;
    }
  }

  async listSchedules(createdBy?: ObjectId): Promise<ScheduleRecord[]> {
    const collection = await this.collection<ScheduleRecord>('schedules');
    const filter: Filter<ScheduleRecord> = createdBy ? { createdBy } : {};
    return collection.find(filter).sort({ departureTimeOfDay: 1, createdAt: 1 }).toArray();
  }

  async findScheduleById(id: ObjectId): Promise<ScheduleRecord | null> {
    const collection = await this.collection<ScheduleRecord>('schedules');
    return collection.findOne({ _id: id });
  }

  async findActiveSchedulesByIds(ids: ObjectId[]): Promise<ScheduleRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const collection = await this.collection<ScheduleRecord>('schedules');
    return collection.find({ _id: { $in: ids }, active: true }).toArray();
  }

  async listActiveSchedulesForDay(day: number): Promise<ScheduleRecord[]> {
    const collection = await this.collection<ScheduleRecord>('schedules');
    return collection.find({ active: true, operatingDays: day }).toArray();
  }

  async insertSchedule(record: ScheduleRecord): Promise<void> {
    const collection = await this.collection<ScheduleRecord>('schedules');
    await collection.insertOne(record);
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
    const collection = await this.collection<ScheduleRecord>('schedules');
    return collection.findOneAndUpdate({ _id: id }, { $set: update }, { returnDocument: 'after' });
  }

  async insertDepartureIfAbsent(record: DepartureRecord): Promise<void> {
    const collection = await this.collection<DepartureRecord>('departures');
    try {
      await collection.insertOne(record);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return; // Idempotent materialisation on (scheduleId, serviceDate).
      }
      throw error;
    }
  }

  async findDepartureById(id: ObjectId): Promise<DepartureRecord | null> {
    const collection = await this.collection<DepartureRecord>('departures');
    return collection.findOne({ _id: id });
  }

  async findDeparturesByRouteIdsAndDates(
    routeIds: ObjectId[],
    dates: string[],
  ): Promise<DepartureRecord[]> {
    if (routeIds.length === 0 || dates.length === 0) {
      return [];
    }
    const collection = await this.collection<DepartureRecord>('departures');
    return collection
      .find({
        routeId: { $in: routeIds },
        serviceDate: { $in: dates },
        status: 'scheduled',
      })
      .sort({ departureAt: 1, _id: 1 })
      .toArray();
  }

  async findDeparturesByScheduleId(scheduleId: ObjectId): Promise<DepartureRecord[]> {
    const collection = await this.collection<DepartureRecord>('departures');
    return collection.find({ scheduleId }).sort({ serviceDate: 1 }).toArray();
  }

  async listDeparturesForOperator(date: string, trainIds?: ObjectId[]): Promise<DepartureRecord[]> {
    if (trainIds && trainIds.length === 0) {
      return [];
    }
    const collection = await this.collection<DepartureRecord>('departures');
    const filter: Filter<DepartureRecord> = { serviceDate: date };
    if (trainIds) {
      filter.trainId = { $in: trainIds };
    }
    return collection.find(filter).sort({ departureAt: 1, _id: 1 }).toArray();
  }

  async updateDepartureIfUnsold(id: ObjectId, update: DepartureMetadataUpdate): Promise<void> {
    const collection = await this.collection<DepartureRecord>('departures');
    const filter = {
      _id: id,
      'seats.state': { $ne: 'sold' },
    } as Filter<DepartureRecord>;
    const updateDoc = { $set: update } as UpdateFilter<DepartureRecord>;
    await collection.updateOne(filter, updateDoc);
  }

  async hasSoldSeatForRoute(routeId: ObjectId): Promise<boolean> {
    const collection = await this.collection<DepartureRecord>('departures');
    const filter = {
      routeId,
      'seats.state': 'sold',
    } as Filter<DepartureRecord>;
    const found = await collection.findOne(filter, { projection: { _id: 1 } });
    return found !== null;
  }

  async hasSoldSeatForSchedule(scheduleId: ObjectId): Promise<boolean> {
    const collection = await this.collection<DepartureRecord>('departures');
    const filter = {
      scheduleId,
      'seats.state': 'sold',
    } as Filter<DepartureRecord>;
    const found = await collection.findOne(filter, { projection: { _id: 1 } });
    return found !== null;
  }

  async getMaxAllocatedSeatsForTrain(trainId: ObjectId, now: Date): Promise<number> {
    const collection = await this.collection<DepartureRecord>('departures');
    const departures = await collection.find({ trainId }, { projection: { seats: 1 } }).toArray();

    let maxAllocated = 0;
    for (const departure of departures) {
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
}
