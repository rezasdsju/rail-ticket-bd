import '../test-env.js';
import { createServer, type Server } from 'node:http';
import { ObjectId } from 'mongodb';
import { createApp } from '../../src/app.js';
import { capabilitiesForRole, type Actor, type Role } from '../../src/modules/auth/public.js';
import type { DepartureRecord, StationRecord } from '../../src/modules/catalog/public.js';
import { CATALOG_SCHEMA_VERSION } from '../../src/modules/catalog/catalog.types.js';
import { InMemoryCatalogRepository } from './in-memory-catalog.repository.js';
import { InMemorySessionRepository } from './in-memory-session.repository.js';

export const FIXED_NOW = new Date('2026-12-15T06:00:00.000Z'); // 12:00 Asia/Dhaka
export const TODAY = '2026-12-15';

export const TOKENS = {
  admin: 'admin-session-token',
  operatorA: 'operator-a-session-token',
  operatorB: 'operator-b-session-token',
  passenger: 'passenger-session-token',
  suspended: 'suspended-session-token',
  pending: 'pending-session-token',
} as const;

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
}

export interface RequestOptions {
  method?: string;
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface TestContext {
  repo: InMemoryCatalogRepository;
  sessions: InMemorySessionRepository;
  baseUrl: string;
  actors: {
    admin: Actor;
    operatorA: Actor;
    operatorB: Actor;
    passenger: Actor;
    pending: Actor;
  };
  now(): Date;
  setNow(date: Date): void;
  request<T = unknown>(path: string, options?: RequestOptions): Promise<ApiResponse<T>>;
  seedStation(input: {
    code: string;
    name: string;
    city: string;
    active?: boolean;
  }): Promise<StationRecord>;
  close(): Promise<void>;
}

function makeActor(
  role: Role,
  overrides: Partial<Pick<Actor, 'id' | 'name' | 'email' | 'status'>> = {},
): Actor {
  return {
    id: overrides.id ?? new ObjectId().toHexString(),
    name: overrides.name ?? `${role} user`,
    email: overrides.email ?? `${role}@example.test`,
    role,
    status: overrides.status ?? 'active',
    capabilities: capabilitiesForRole(role),
  };
}

export async function startTestContext(initialNow: Date = FIXED_NOW): Promise<TestContext> {
  const repo = new InMemoryCatalogRepository();
  const sessions = new InMemorySessionRepository();

  const admin = makeActor('admin');
  const operatorA = makeActor('operator', { name: 'Operator A', email: 'op-a@example.test' });
  const operatorB = makeActor('operator', { name: 'Operator B', email: 'op-b@example.test' });
  const passenger = makeActor('passenger');
  const pending = makeActor('operator', { status: 'pending_verification' });

  sessions.addToken(TOKENS.admin, { kind: 'authenticated', actor: admin });
  sessions.addToken(TOKENS.operatorA, { kind: 'authenticated', actor: operatorA });
  sessions.addToken(TOKENS.operatorB, { kind: 'authenticated', actor: operatorB });
  sessions.addToken(TOKENS.passenger, { kind: 'authenticated', actor: passenger });
  sessions.addToken(TOKENS.suspended, { kind: 'suspended' });
  sessions.addToken(TOKENS.pending, { kind: 'authenticated', actor: pending });

  let current = new Date(initialNow);
  const clock = (): Date => new Date(current);
  const app = createApp({
    catalogRepository: repo,
    sessionRepository: sessions,
    clock,
  });

  const server: Server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Test server did not bind to a TCP port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function request<T = unknown>(
    path: string,
    options: RequestOptions = {},
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    if (options.token) {
      headers.cookie = `rt_session=${options.token}`;
    }

    const response = await fetch(`${baseUrl}/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(body !== undefined ? { body } : {}),
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: response.status, body: parsed as T, headers: response.headers };
  }

  async function seedStation(input: {
    code: string;
    name: string;
    city: string;
    active?: boolean;
  }): Promise<StationRecord> {
    const record: StationRecord = {
      _id: new ObjectId(),
      code: input.code,
      name: input.name,
      city: input.city,
      active: input.active ?? true,
      schemaVersion: CATALOG_SCHEMA_VERSION,
    };
    await repo.insertStation(record);
    return record;
  }

  async function close(): Promise<void> {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  return {
    repo,
    sessions,
    baseUrl,
    actors: { admin, operatorA, operatorB, passenger, pending },
    now: () => new Date(current),
    setNow: (date: Date) => {
      current = new Date(date);
    },
    request,
    seedStation,
    close,
  };
}

export interface BaseFixture {
  dhaka: StationRecord;
  comilla: StationRecord;
  chattogram: StationRecord;
  sylhet: StationRecord;
  inactiveStation: StationRecord;
  trainId: string;
  routeId: string;
  scheduleId: string;
}

export interface RouteStopInput {
  stationId: string;
  sequence: number;
  arrivalOffsetMin: number;
  departureOffsetMin: number;
  distanceKm?: number;
}

export function baseRouteStops(
  dhaka: StationRecord,
  comilla: StationRecord,
  chattogram: StationRecord,
): RouteStopInput[] {
  return [
    {
      stationId: dhaka._id.toHexString(),
      sequence: 1,
      arrivalOffsetMin: 0,
      departureOffsetMin: 0,
      distanceKm: 0,
    },
    {
      stationId: comilla._id.toHexString(),
      sequence: 2,
      arrivalOffsetMin: 120,
      departureOffsetMin: 125,
      distanceKm: 100,
    },
    {
      stationId: chattogram._id.toHexString(),
      sequence: 3,
      arrivalOffsetMin: 300,
      departureOffsetMin: 300,
      distanceKm: 300,
    },
  ];
}

export async function createBaseFixture(
  ctx: TestContext,
  options: { departureTimeOfDay?: string; operatingDays?: number[]; fareAmount?: number } = {},
): Promise<BaseFixture> {
  const dhaka = await ctx.seedStation({ code: 'DHK', name: 'Dhaka', city: 'Dhaka' });
  const comilla = await ctx.seedStation({ code: 'CML', name: 'Comilla', city: 'Comilla' });
  const chattogram = await ctx.seedStation({
    code: 'CTG',
    name: 'Chattogram',
    city: 'Chattogram',
  });
  const sylhet = await ctx.seedStation({ code: 'SYL', name: 'Sylhet', city: 'Sylhet' });
  const inactiveStation = await ctx.seedStation({
    code: 'OLD',
    name: 'Old Town',
    city: 'Old Town',
    active: false,
  });

  const trainRes = await ctx.request<{ id: string }>('/operator/trains', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: { number: '701', name: 'Subarna Express', seatCapacity: 100 },
  });
  if (trainRes.status !== 201) {
    throw new Error(`Fixture train creation failed: ${JSON.stringify(trainRes.body)}`);
  }

  const routeRes = await ctx.request<{ id: string }>('/operator/routes', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: {
      code: 'DHK-CTG',
      name: 'Dhaka to Chattogram',
      stops: baseRouteStops(dhaka, comilla, chattogram),
    },
  });
  if (routeRes.status !== 201) {
    throw new Error(`Fixture route creation failed: ${JSON.stringify(routeRes.body)}`);
  }

  const scheduleRes = await ctx.request<{ id: string }>('/operator/schedules', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: {
      trainId: trainRes.body.id,
      routeId: routeRes.body.id,
      departureTimeOfDay: options.departureTimeOfDay ?? '18:00',
      operatingDays: options.operatingDays ?? [0, 1, 2, 3, 4, 5, 6],
      fareAmount: options.fareAmount ?? 450.5,
    },
  });
  if (scheduleRes.status !== 201) {
    throw new Error(`Fixture schedule creation failed: ${JSON.stringify(scheduleRes.body)}`);
  }

  return {
    dhaka,
    comilla,
    chattogram,
    sylhet,
    inactiveStation,
    trainId: trainRes.body.id,
    routeId: routeRes.body.id,
    scheduleId: scheduleRes.body.id,
  };
}

export function departureForScheduleDate(
  ctx: TestContext,
  scheduleId: string,
  serviceDate: string,
): DepartureRecord {
  const departure = ctx.repo.departures.find(
    (candidate) =>
      candidate.scheduleId.toHexString() === scheduleId && candidate.serviceDate === serviceDate,
  );
  if (!departure) {
    throw new Error(`No departure for schedule ${scheduleId} on ${serviceDate}`);
  }
  return departure;
}
