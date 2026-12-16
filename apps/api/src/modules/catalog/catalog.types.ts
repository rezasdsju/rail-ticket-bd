import type { Decimal128, ObjectId } from 'mongodb';
import type { SeatLifecycleState } from '../inventory/public.js';

export const CATALOG_SCHEMA_VERSION = 1;

export interface StationRecord {
  _id: ObjectId;
  code: string;
  name: string;
  city: string;
  active: boolean;
  schemaVersion: number;
}

export interface TrainRecord {
  _id: ObjectId;
  number: string;
  name: string;
  seatCapacity: number;
  active: boolean;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
}

export interface RouteStopRecord {
  stationId: ObjectId;
  sequence: number;
  arrivalOffsetMin: number;
  departureOffsetMin: number;
  distanceKm: number;
}

export interface RouteRecord {
  _id: ObjectId;
  code: string;
  name: string;
  stops: RouteStopRecord[];
  active: boolean;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
}

export interface ScheduleRecord {
  _id: ObjectId;
  trainId: ObjectId;
  routeId: ObjectId;
  departureTimeOfDay: string;
  operatingDays: number[];
  fareAmount: Decimal128;
  currency: 'BDT';
  active: boolean;
  validFrom: Date | null;
  validTo: Date | null;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
}

export interface SeatRecord {
  no: number;
  label: string;
  state: SeatLifecycleState;
  holdId: ObjectId | null;
  holdExpiresAt: Date | null;
  bookingId: ObjectId | null;
  soldAt: Date | null;
}

export interface DepartureRecord {
  _id: ObjectId;
  scheduleId: ObjectId;
  trainId: ObjectId;
  routeId: ObjectId;
  serviceDate: string;
  departureAt: Date;
  arrivalAt: Date;
  fareAmount: Decimal128;
  currency: 'BDT';
  trainName: string;
  trainNumber: string;
  status: 'scheduled' | 'departed' | 'cancelled';
  seats: SeatRecord[];
  inventoryVersion: number;
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
}

export interface DepartureMetadataUpdate {
  trainId?: ObjectId;
  trainName?: string;
  trainNumber?: string;
  routeId?: ObjectId;
  departureAt?: Date;
  arrivalAt?: Date;
  fareAmount?: Decimal128;
  currency?: 'BDT';
  updatedAt?: Date;
  seats?: SeatRecord[];
}

// API DTOs matching docs/openapi.yaml catalog schemas.

export interface StationDto {
  id: string;
  code: string;
  name: string;
  city: string;
}

export interface TrainDto {
  id: string;
  number: string;
  name: string;
  seatCapacity: number;
  active: boolean;
}

export interface RouteStopDto {
  stationId: string;
  stationName: string;
  sequence: number;
  arrivalOffsetMin: number;
  departureOffsetMin: number;
  distanceKm: number;
}

export interface RouteDto {
  id: string;
  code: string;
  name: string;
  active: boolean;
  stops: RouteStopDto[];
}

export interface ScheduleDto {
  id: string;
  trainId: string;
  routeId: string;
  departureTimeOfDay: string;
  operatingDays: number[];
  fareAmount: number;
  currency: 'BDT';
  active: boolean;
}

export interface SearchDepartureDto {
  id: string;
  trainName: string;
  trainNumber: string;
  origin: string;
  destination: string;
  departureAt: string;
  arrivalAt: string;
  durationMin: number;
  fareAmount: number;
  currency: string;
  seatsAvailable: number;
}

export interface PaginationDto {
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

export interface SearchResponseDto {
  data: SearchDepartureDto[];
  pagination: PaginationDto;
  window: { from: string; to: string };
}

export interface OperatorDepartureDto {
  id: string;
  trainName: string;
  departureAt: string;
  fareAmount: number;
  sold: number;
  held: number;
  available: number;
  status: string;
}
