import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import {
  baseRouteStops,
  createBaseFixture,
  departureForScheduleDate,
  FIXED_NOW,
  startTestContext,
  TODAY,
  TOKENS,
  type ApiResponse,
  type BaseFixture,
  type TestContext,
} from './helpers/test-context.js';

interface ValidationIssue {
  path: string;
  message: string;
}

interface ErrorBody {
  error: {
    code: string;
    message: string;
    traceId: string;
    details?: {
      issues?: ValidationIssue[];
      allocatedSeats?: number;
      requestedCapacity?: number;
      window?: { from: string; to: string };
      [key: string]: unknown;
    };
  };
}

interface StationBody {
  id: string;
  code: string;
  name: string;
  city: string;
}

interface TrainBody {
  id: string;
  number: string;
  name: string;
  seatCapacity: number;
  active: boolean;
}

interface StopBody {
  stationId: string;
  stationName: string;
  sequence: number;
  arrivalOffsetMin: number;
  departureOffsetMin: number;
  distanceKm: number;
}

interface RouteBody {
  id: string;
  code: string;
  name: string;
  active: boolean;
  stops: StopBody[];
}

interface ScheduleBody {
  id: string;
  trainId: string;
  routeId: string;
  departureTimeOfDay: string;
  operatingDays: number[];
  fareAmount: number;
  currency: string;
  active: boolean;
}

interface SearchDepartureBody {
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

interface SearchBody {
  data: SearchDepartureBody[];
  pagination: { page: number; limit: number; total: number; hasMore: boolean };
  window: { from: string; to: string };
}

interface SeatBody {
  no: number;
  label: string;
  state: 'available' | 'held' | 'sold';
  holdExpiresAt: string | null;
  mine: boolean;
}

interface DepartureDetailBody extends SearchDepartureBody {
  seats: SeatBody[];
  bookingClosesAt: string;
}

interface SeatMapBody {
  departureId: string;
  seats: SeatBody[];
  availableCount: number;
  fetchedAt: string;
}

interface OperatorDepartureBody {
  id: string;
  trainName: string;
  departureAt: string;
  fareAmount: number;
  sold: number;
  held: number;
  available: number;
  status: string;
}

interface OperatorDepartureListBody {
  data: OperatorDepartureBody[];
}

let ctx!: TestContext;
let base!: BaseFixture;

beforeEach(async () => {
  ctx = await startTestContext();
  base = await createBaseFixture(ctx);
});

afterEach(async () => {
  await ctx?.close();
});

function searchPath(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      query.set(key, String(value));
    }
  }
  return `/search?${query.toString()}`;
}

function stop(
  station: { _id: ObjectId },
  sequence: number,
  arrivalOffsetMin: number,
  departureOffsetMin: number,
  distanceKm: number,
) {
  return {
    stationId: station._id.toHexString(),
    sequence,
    arrivalOffsetMin,
    departureOffsetMin,
    distanceKm,
  };
}

async function createSchedule(
  body: Record<string, unknown>,
  token: string = TOKENS.operatorA,
): Promise<ApiResponse<ScheduleBody | ErrorBody>> {
  return ctx.request<ScheduleBody | ErrorBody>('/operator/schedules', {
    method: 'POST',
    token,
    body,
  });
}

// ---------------------------------------------------------------------------
// Authentication, capabilities and operator ownership
// ---------------------------------------------------------------------------

test('operator routes reject unauthenticated, passenger, suspended and pending users', async () => {
  const unauthenticated = await ctx.request<ErrorBody>('/operator/trains');
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, 'UNAUTHENTICATED');

  const passenger = await ctx.request<ErrorBody>('/operator/trains', {
    token: TOKENS.passenger,
  });
  assert.equal(passenger.status, 403);
  assert.equal(passenger.body.error.code, 'FORBIDDEN');

  const suspended = await ctx.request<ErrorBody>('/operator/trains', {
    token: TOKENS.suspended,
  });
  assert.equal(suspended.status, 403);
  assert.equal(suspended.body.error.code, 'ACCOUNT_SUSPENDED');

  const pending = await ctx.request<ErrorBody>('/operator/trains', {
    token: TOKENS.pending,
  });
  assert.equal(pending.status, 403);
  assert.equal(pending.body.error.code, 'FORBIDDEN');

  const unauthenticatedCreate = await ctx.request<ErrorBody>('/operator/trains', {
    method: 'POST',
    body: { number: '999', name: 'No Auth', seatCapacity: 100 },
  });
  assert.equal(unauthenticatedCreate.status, 401);

  const operatorDeparturesNoAuth = await ctx.request<ErrorBody>(
    `/operator/departures?date=${TODAY}`,
  );
  assert.equal(operatorDeparturesNoAuth.status, 401);

  const operatorDeparturesPassenger = await ctx.request<ErrorBody>(
    `/operator/departures?date=${TODAY}`,
    { token: TOKENS.passenger },
  );
  assert.equal(operatorDeparturesPassenger.status, 403);
});

test('operators only see and modify their own trains, routes and schedules', async () => {
  const ownTrains = await ctx.request<{ data: TrainBody[] }>('/operator/trains', {
    token: TOKENS.operatorA,
  });
  assert.equal(ownTrains.status, 200);
  assert.deepEqual(
    ownTrains.body.data.map((train) => train.id),
    [base.trainId],
  );

  const otherTrains = await ctx.request<{ data: TrainBody[] }>('/operator/trains', {
    token: TOKENS.operatorB,
  });
  assert.equal(otherTrains.status, 200);
  assert.deepEqual(otherTrains.body.data, []);

  const otherRoutes = await ctx.request<{ data: RouteBody[] }>('/operator/routes', {
    token: TOKENS.operatorB,
  });
  assert.deepEqual(otherRoutes.body.data, []);

  const otherSchedules = await ctx.request<{ data: ScheduleBody[] }>('/operator/schedules', {
    token: TOKENS.operatorB,
  });
  assert.deepEqual(otherSchedules.body.data, []);

  const getTrain = await ctx.request<ErrorBody>(`/operator/trains/${base.trainId}`, {
    token: TOKENS.operatorB,
  });
  assert.equal(getTrain.status, 404);
  assert.equal(getTrain.body.error.code, 'NOT_FOUND');

  const patchTrain = await ctx.request<ErrorBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.operatorB,
    body: { name: 'Hijacked' },
  });
  assert.equal(patchTrain.status, 404);
  assert.equal(patchTrain.body.error.code, 'NOT_FOUND');

  const getRoute = await ctx.request<ErrorBody>(`/operator/routes/${base.routeId}`, {
    token: TOKENS.operatorB,
  });
  assert.equal(getRoute.status, 404);

  const patchRoute = await ctx.request<ErrorBody>(`/operator/routes/${base.routeId}`, {
    method: 'PATCH',
    token: TOKENS.operatorB,
    body: { name: 'Hijacked Route' },
  });
  assert.equal(patchRoute.status, 404);

  const patchSchedule = await ctx.request<ErrorBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.operatorB,
    body: { fareAmount: 1 },
  });
  assert.equal(patchSchedule.status, 404);

  const otherDepartures = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}`,
    { token: TOKENS.operatorB },
  );
  assert.equal(otherDepartures.status, 200);
  assert.deepEqual(otherDepartures.body.data, []);

  const ownRoute = await ctx.request<RouteBody>(`/operator/routes/${base.routeId}`, {
    token: TOKENS.operatorA,
  });
  assert.equal(ownRoute.status, 200);
  assert.equal(ownRoute.body.id, base.routeId);
  assert.deepEqual(
    ownRoute.body.stops.map((item) => item.stationName),
    ['Dhaka', 'Comilla', 'Chattogram'],
  );

  const ownDeparture = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}`,
    { token: TOKENS.operatorA },
  );
  assert.equal(ownDeparture.status, 200);
  assert.equal(ownDeparture.body.data.length, 1);
});

test('admins can list and modify any operator resources', async () => {
  const trains = await ctx.request<{ data: TrainBody[] }>('/operator/trains', {
    token: TOKENS.admin,
  });
  assert.equal(trains.status, 200);
  assert.equal(trains.body.data.length, 1);

  const routes = await ctx.request<{ data: RouteBody[] }>('/operator/routes', {
    token: TOKENS.admin,
  });
  assert.equal(routes.body.data.length, 1);

  const schedules = await ctx.request<{ data: ScheduleBody[] }>('/operator/schedules', {
    token: TOKENS.admin,
  });
  assert.equal(schedules.body.data.length, 1);

  const patchTrain = await ctx.request<TrainBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.admin,
    body: { name: 'Admin Renamed Express', seatCapacity: 90 },
  });
  assert.equal(patchTrain.status, 200);
  assert.equal(patchTrain.body.name, 'Admin Renamed Express');
  assert.equal(patchTrain.body.seatCapacity, 90);

  const patchRoute = await ctx.request<RouteBody>(`/operator/routes/${base.routeId}`, {
    method: 'PATCH',
    token: TOKENS.admin,
    body: { name: 'Admin Renamed Route' },
  });
  assert.equal(patchRoute.status, 200);
  assert.equal(patchRoute.body.name, 'Admin Renamed Route');

  const patchSchedule = await ctx.request<ScheduleBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.admin,
    body: { fareAmount: 500 },
  });
  assert.equal(patchSchedule.status, 200);
  assert.equal(patchSchedule.body.fareAmount, 500);
});

test('operators cannot reference another operator train or route in schedules', async () => {
  const bTrainRes = await ctx.request<TrainBody>('/operator/trains', {
    method: 'POST',
    token: TOKENS.operatorB,
    body: { number: '702', name: 'Paharika Express', seatCapacity: 100 },
  });
  assert.equal(bTrainRes.status, 201);

  const bRouteRes = await ctx.request<RouteBody>('/operator/routes', {
    method: 'POST',
    token: TOKENS.operatorB,
    body: {
      code: 'B-DHK-CTG',
      name: 'Operator B Route',
      stops: baseRouteStops(base.dhaka, base.comilla, base.chattogram),
    },
  });
  assert.equal(bRouteRes.status, 201);

  const crossSchedule = await createSchedule({
    trainId: bTrainRes.body.id,
    routeId: bRouteRes.body.id,
    departureTimeOfDay: '18:30',
    operatingDays: [0, 1, 2, 3, 4, 5, 6],
    fareAmount: 400,
  });
  assert.equal(crossSchedule.status, 422);
  const crossBody = crossSchedule.body as ErrorBody;
  assert.equal(crossBody.error.code, 'VALIDATION_FAILED');
  const paths = crossBody.error.details?.issues?.map((issue) => issue.path) ?? [];
  assert.ok(paths.includes('trainId'));
  assert.ok(paths.includes('routeId'));

  const mixedSchedule = await createSchedule({
    trainId: base.trainId,
    routeId: bRouteRes.body.id,
    departureTimeOfDay: '18:30',
    operatingDays: [0, 1, 2, 3, 4, 5, 6],
    fareAmount: 400,
  });
  assert.equal(mixedSchedule.status, 422);

  const ownBSchedule = await createSchedule(
    {
      trainId: bTrainRes.body.id,
      routeId: bRouteRes.body.id,
      departureTimeOfDay: '18:30',
      operatingDays: [0, 1, 2, 3, 4, 5, 6],
      fareAmount: 400,
    },
    TOKENS.operatorB,
  );
  assert.equal(ownBSchedule.status, 201);

  // Operator A still cannot reach Operator B's resources directly.
  const getOtherTrain = await ctx.request<ErrorBody>(`/operator/trains/${bTrainRes.body.id}`, {
    token: TOKENS.operatorA,
  });
  assert.equal(getOtherTrain.status, 404);
  const getOtherRoute = await ctx.request<ErrorBody>(`/operator/routes/${bRouteRes.body.id}`, {
    token: TOKENS.operatorA,
  });
  assert.equal(getOtherRoute.status, 404);
});

// ---------------------------------------------------------------------------
// Stations
// ---------------------------------------------------------------------------

test('stations endpoint lists active stations and supports typeahead queries', async () => {
  const all = await ctx.request<{ data: StationBody[] }>('/stations');
  assert.equal(all.status, 200);
  assert.deepEqual(
    all.body.data.map((station) => station.code),
    ['CTG', 'CML', 'DHK', 'SYL'],
  );
  assert.ok(!all.body.data.some((station) => station.code === 'OLD'));

  const byName = await ctx.request<{ data: StationBody[] }>('/stations?q=dha');
  assert.deepEqual(
    byName.body.data.map((station) => station.name),
    ['Dhaka'],
  );

  const byCode = await ctx.request<{ data: StationBody[] }>('/stations?q=CTG');
  assert.deepEqual(
    byCode.body.data.map((station) => station.code),
    ['CTG'],
  );

  const byCity = await ctx.request<{ data: StationBody[] }>('/stations?q=chattogram');
  assert.deepEqual(
    byCity.body.data.map((station) => station.code),
    ['CTG'],
  );

  const inactive = await ctx.request<{ data: StationBody[] }>('/stations?q=old');
  assert.deepEqual(inactive.body.data, []);

  const emptyQuery = await ctx.request<ErrorBody>('/stations?q=');
  assert.equal(emptyQuery.status, 422);
  assert.equal(emptyQuery.body.error.code, 'VALIDATION_FAILED');

  const tooLong = await ctx.request<ErrorBody>(`/stations?q=${'a'.repeat(41)}`);
  assert.equal(tooLong.status, 422);
});

// ---------------------------------------------------------------------------
// Trains and capacity guard
// ---------------------------------------------------------------------------

test('train writes validate input and reject duplicate numbers', async () => {
  const invalidCases: Array<Record<string, unknown>> = [
    { number: 'abc', name: 'Bad number', seatCapacity: 100 },
    { number: '1234567', name: 'Too many digits', seatCapacity: 100 },
    { number: '800', name: 'Too many seats', seatCapacity: 101 },
    { number: '801', name: 'No seats', seatCapacity: 0 },
    { number: '802', name: 'Fractional seats', seatCapacity: 10.5 },
    { number: '803', name: '   ', seatCapacity: 100 },
    { number: '804', name: 'Missing capacity' },
  ];

  for (const body of invalidCases) {
    const res = await ctx.request<ErrorBody>('/operator/trains', {
      method: 'POST',
      token: TOKENS.operatorA,
      body,
    });
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }

  const duplicate = await ctx.request<ErrorBody>('/operator/trains', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: { number: '701', name: 'Duplicate', seatCapacity: 100 },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'VALIDATION_FAILED');

  const created = await ctx.request<TrainBody>('/operator/trains', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: { number: '805', name: 'Mahanagar Express', seatCapacity: 80 },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.number, '805');
  assert.equal(created.body.seatCapacity, 80);
  assert.equal(created.body.active, true);

  const updated = await ctx.request<TrainBody>(`/operator/trains/${created.body.id}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { name: 'Mahanagar Updated', seatCapacity: 75, active: false },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.name, 'Mahanagar Updated');
  assert.equal(updated.body.seatCapacity, 75);
  assert.equal(updated.body.active, false);

  const emptyPatch = await ctx.request<ErrorBody>(`/operator/trains/${created.body.id}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: {},
  });
  assert.equal(emptyPatch.status, 422);

  const invalidPatch = await ctx.request<ErrorBody>(`/operator/trains/${created.body.id}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { seatCapacity: 101 },
  });
  assert.equal(invalidPatch.status, 422);

  const missingId = new ObjectId().toHexString();
  const notFound = await ctx.request<ErrorBody>(`/operator/trains/${missingId}`, {
    token: TOKENS.operatorA,
  });
  assert.equal(notFound.status, 404);

  const malformedId = await ctx.request<ErrorBody>('/operator/trains/not-an-object-id', {
    token: TOKENS.operatorA,
  });
  assert.equal(malformedId.status, 404);
});

test('capacity cannot be reduced below sold plus actively held seats', async () => {
  const departure = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  ctx.repo.markSeatSold(departure._id, 1, FIXED_NOW);
  ctx.repo.markSeatSold(departure._id, 2, FIXED_NOW);
  ctx.repo.markSeatHeld(departure._id, 3, new Date(FIXED_NOW.getTime() + 10 * 60_000));
  // Already expired at the current clock: must not count as allocated.
  ctx.repo.markSeatHeld(departure._id, 4, new Date(FIXED_NOW.getTime() - 60_000));

  const belowAllocated = await ctx.request<ErrorBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { seatCapacity: 2 },
  });
  assert.equal(belowAllocated.status, 409);
  assert.equal(belowAllocated.body.error.code, 'CAPACITY_BELOW_ALLOCATED');
  assert.equal(belowAllocated.body.error.details?.allocatedSeats, 3);
  assert.equal(belowAllocated.body.error.details?.requestedCapacity, 2);

  const atAllocated = await ctx.request<TrainBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { seatCapacity: 3 },
  });
  assert.equal(atAllocated.status, 200);
  assert.equal(atAllocated.body.seatCapacity, 3);

  // After the held seat expires, only the two sold seats remain allocated.
  ctx.setNow(new Date(FIXED_NOW.getTime() + 60 * 60_000));
  const stillBelow = await ctx.request<ErrorBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { seatCapacity: 1 },
  });
  assert.equal(stillBelow.status, 409);
  assert.equal(stillBelow.body.error.code, 'CAPACITY_BELOW_ALLOCATED');
  assert.equal(stillBelow.body.error.details?.allocatedSeats, 2);

  const reducedToSold = await ctx.request<TrainBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { seatCapacity: 2 },
  });
  assert.equal(reducedToSold.status, 200);
  assert.equal(reducedToSold.body.seatCapacity, 2);
});

// ---------------------------------------------------------------------------
// Routes validation and freeze
// ---------------------------------------------------------------------------

test('route writes validate stops, ordering, timing, distances and uniqueness', async () => {
  let codeCounter = 0;
  const nextCode = (): string => `RT-${++codeCounter}`;

  const invalidStopSets: Array<Array<Record<string, unknown>>> = [
    // Unknown station.
    [stop({ _id: new ObjectId() }, 1, 0, 0, 0), stop(base.comilla, 2, 120, 125, 100)],
    // Inactive station.
    [stop(base.inactiveStation, 1, 0, 0, 0), stop(base.comilla, 2, 120, 125, 100)],
    // Duplicate station.
    [stop(base.dhaka, 1, 0, 0, 0), stop(base.dhaka, 2, 120, 120, 100)],
    // Sequences not strictly increasing.
    [stop(base.dhaka, 2, 0, 0, 0), stop(base.comilla, 2, 120, 120, 100)],
    // Negative offset.
    [stop(base.dhaka, 1, -1, 0, 0), stop(base.comilla, 2, 120, 120, 100)],
    // Departure before arrival at a stop.
    [stop(base.dhaka, 1, 0, 0, 0), stop(base.comilla, 2, 120, 110, 100)],
    // Overlaps previous stop departure.
    [stop(base.dhaka, 1, 0, 30, 0), stop(base.comilla, 2, 20, 60, 100)],
    // Decreasing distance.
    [stop(base.dhaka, 1, 0, 0, 100), stop(base.comilla, 2, 120, 120, 50)],
    // Zero travel duration.
    [stop(base.dhaka, 1, 0, 100, 0), stop(base.comilla, 2, 100, 100, 100)],
    // Too few stops.
    [stop(base.dhaka, 1, 0, 0, 0)],
  ];

  for (const stops of invalidStopSets) {
    const res = await ctx.request<ErrorBody>('/operator/routes', {
      method: 'POST',
      token: TOKENS.operatorA,
      body: { code: nextCode(), name: 'Invalid Route', stops },
    });
    assert.equal(res.status, 422, JSON.stringify(stops));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }

  const unknownStationRes = await ctx.request<ErrorBody>('/operator/routes', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: {
      code: nextCode(),
      name: 'Unknown Station Route',
      stops: [stop({ _id: new ObjectId() }, 1, 0, 0, 0), stop(base.comilla, 2, 120, 120, 100)],
    },
  });
  assert.equal(unknownStationRes.status, 422);
  const unknownStationIssues = unknownStationRes.body.error.details?.issues ?? [];
  assert.ok(unknownStationIssues.some((issue) => issue.path === 'stops.0.stationId'));

  const duplicateCode = await ctx.request<ErrorBody>('/operator/routes', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: {
      code: 'DHK-CTG',
      name: 'Duplicate Code Route',
      stops: baseRouteStops(base.dhaka, base.comilla, base.chattogram),
    },
  });
  assert.equal(duplicateCode.status, 409);
  assert.equal(duplicateCode.body.error.code, 'VALIDATION_FAILED');

  const created = await ctx.request<RouteBody>('/operator/routes', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: {
      code: 'SYL-DHK',
      name: 'Sylhet to Dhaka',
      stops: [stop(base.sylhet, 1, 0, 0, 0), stop(base.dhaka, 2, 180, 180, 250)],
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.code, 'SYL-DHK');
  assert.equal(created.body.active, true);
  assert.deepEqual(
    created.body.stops.map((item) => ({
      sequence: item.sequence,
      stationName: item.stationName,
      distanceKm: item.distanceKm,
    })),
    [
      { sequence: 1, stationName: 'Sylhet', distanceKm: 0 },
      { sequence: 2, stationName: 'Dhaka', distanceKm: 250 },
    ],
  );

  const missingId = new ObjectId().toHexString();
  const notFound = await ctx.request<ErrorBody>(`/operator/routes/${missingId}`, {
    token: TOKENS.operatorA,
  });
  assert.equal(notFound.status, 404);
});

test('routes with a sold seat are frozen except for activation changes', async () => {
  const departure = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  ctx.repo.markSeatSold(departure._id, 1, FIXED_NOW);

  const changeName = await ctx.request<ErrorBody>(`/operator/routes/${base.routeId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { name: 'Frozen Rename' },
  });
  assert.equal(changeName.status, 409);
  assert.equal(changeName.body.error.code, 'RECORD_FROZEN');

  const changeStops = await ctx.request<ErrorBody>(`/operator/routes/${base.routeId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: {
      stops: [stop(base.dhaka, 1, 0, 0, 0), stop(base.chattogram, 2, 300, 300, 300)],
    },
  });
  assert.equal(changeStops.status, 409);
  assert.equal(changeStops.body.error.code, 'RECORD_FROZEN');

  const deactivate = await ctx.request<RouteBody>(`/operator/routes/${base.routeId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { active: false },
  });
  assert.equal(deactivate.status, 200);
  assert.equal(deactivate.body.active, false);
});

// ---------------------------------------------------------------------------
// Schedules validation, materialisation and freeze
// ---------------------------------------------------------------------------

test('schedule writes reject invalid references, times, days, fares and inactive assets', async () => {
  const missingTrainId = new ObjectId().toHexString();
  const missingRouteId = new ObjectId().toHexString();

  const invalidCases: Array<{ label: string; body: Record<string, unknown>; issuePath?: string }> =
    [
      {
        label: 'malformed train id',
        body: {
          trainId: 'not-an-id',
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [1],
          fareAmount: 400,
        },
        issuePath: 'trainId',
      },
      {
        label: 'unknown train',
        body: {
          trainId: missingTrainId,
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [1],
          fareAmount: 400,
        },
        issuePath: 'trainId',
      },
      {
        label: 'unknown route',
        body: {
          trainId: base.trainId,
          routeId: missingRouteId,
          departureTimeOfDay: '18:00',
          operatingDays: [1],
          fareAmount: 400,
        },
        issuePath: 'routeId',
      },
      {
        label: 'empty operating days',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [],
          fareAmount: 400,
        },
        issuePath: 'operatingDays',
      },
      {
        label: 'duplicate operating days',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [1, 1],
          fareAmount: 400,
        },
        issuePath: 'operatingDays',
      },
      {
        label: 'out of range operating day',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [7],
          fareAmount: 400,
        },
        issuePath: 'operatingDays',
      },
      {
        label: 'fractional operating day',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [1.5],
          fareAmount: 400,
        },
        issuePath: 'operatingDays',
      },
      {
        label: 'hour 24',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '24:00',
          operatingDays: [1],
          fareAmount: 400,
        },
        issuePath: 'departureTimeOfDay',
      },
      {
        label: 'unpadded hour',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '9:00',
          operatingDays: [1],
          fareAmount: 400,
        },
        issuePath: 'departureTimeOfDay',
      },
      {
        label: 'negative fare',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [1],
          fareAmount: -1,
        },
        issuePath: 'fareAmount',
      },
      {
        label: 'three decimal fare',
        body: {
          trainId: base.trainId,
          routeId: base.routeId,
          departureTimeOfDay: '18:00',
          operatingDays: [1],
          fareAmount: 10.999,
        },
        issuePath: 'fareAmount',
      },
    ];

  for (const testCase of invalidCases) {
    const res = await createSchedule(testCase.body);
    assert.equal(res.status, 422, testCase.label);
    const body = res.body as ErrorBody;
    assert.equal(body.error.code, 'VALIDATION_FAILED');
    if (testCase.issuePath) {
      const paths = body.error.details?.issues?.map((issue) => issue.path) ?? [];
      assert.ok(
        paths.some(
          (issuePath) =>
            issuePath === testCase.issuePath || issuePath.startsWith(`${testCase.issuePath}.`),
        ),
        `${testCase.label}: expected issue path ${testCase.issuePath}, got ${paths.join(', ')}`,
      );
    }
  }

  const inactiveTrain = await ctx.request<TrainBody>('/operator/trains', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: { number: '810', name: 'Stopped Train', seatCapacity: 100, active: false },
  });
  assert.equal(inactiveTrain.status, 201);

  const inactiveTrainSchedule = await createSchedule({
    trainId: inactiveTrain.body.id,
    routeId: base.routeId,
    departureTimeOfDay: '18:00',
    operatingDays: [1],
    fareAmount: 400,
  });
  assert.equal(inactiveTrainSchedule.status, 422);

  const inactiveRoute = await ctx.request<RouteBody>('/operator/routes', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: {
      code: 'INACTIVE-R',
      name: 'Stopped Route',
      active: false,
      stops: [stop(base.dhaka, 1, 0, 0, 0), stop(base.chattogram, 2, 300, 300, 300)],
    },
  });
  assert.equal(inactiveRoute.status, 201);

  const inactiveRouteSchedule = await createSchedule({
    trainId: base.trainId,
    routeId: inactiveRoute.body.id,
    departureTimeOfDay: '18:00',
    operatingDays: [1],
    fareAmount: 400,
  });
  assert.equal(inactiveRouteSchedule.status, 422);
});

test('schedule creation materialises only operating days and is idempotent on search', async () => {
  const operatingDays = [1]; // Mondays
  const created = await createSchedule({
    trainId: base.trainId,
    routeId: base.routeId,
    departureTimeOfDay: '07:00',
    operatingDays,
    fareAmount: 350,
  });
  assert.equal(created.status, 201);
  const schedule = created.body as ScheduleBody;
  assert.deepEqual(schedule.operatingDays, [1]);
  assert.equal(schedule.currency, 'BDT');
  assert.equal(schedule.fareAmount, 350);

  const departures = await ctx.repo.findDeparturesByScheduleId(new ObjectId(schedule.id));
  assert.ok(departures.length > 0);
  for (const departure of departures) {
    const [year, month, day] = departure.serviceDate.split('-').map(Number);
    const weekday = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1)).getUTCDay();
    assert.equal(weekday, 1, `unexpected departure on ${departure.serviceDate}`);
    assert.equal(departure.seats.length, 100);
    assert.equal(departure.seats[0]?.no, 1);
    assert.equal(departure.seats[99]?.no, 100);
  }

  // 2026-12-15..2027-01-14 inclusive contains four Mondays.
  assert.equal(
    departures.map((departure) => departure.serviceDate).join(','),
    '2026-12-21,2026-12-28,2027-01-04,2027-01-11',
  );

  const before = ctx.repo.departures.length;
  // Tuesday 2026-12-15 is not an operating day for this schedule; repeated
  // searches must not create duplicates or manipulate other schedules.
  const firstSearch = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.equal(firstSearch.status, 200);
  const secondSearch = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.equal(secondSearch.status, 200);
  assert.equal(ctx.repo.departures.length, before);
  assert.equal(firstSearch.body.pagination.total, 1);
  assert.equal(secondSearch.body.pagination.total, 1);
});

test('schedule updates rewrite future departures and freeze once a seat is sold', async () => {
  const patchRes = await ctx.request<ScheduleBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { departureTimeOfDay: '19:00', fareAmount: 500 },
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.departureTimeOfDay, '19:00');
  assert.equal(patchRes.body.fareAmount, 500);

  const updatedDeparture = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  assert.equal(updatedDeparture.departureAt.toISOString(), '2026-12-15T13:00:00.000Z');
  assert.equal(Number(updatedDeparture.fareAmount.toString()), 500);

  const search = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.equal(search.body.data.length, 1);
  assert.equal(search.body.data[0]?.departureAt, '2026-12-15T13:00:00.000Z');
  assert.equal(search.body.data[0]?.fareAmount, 500);

  ctx.repo.markSeatSold(updatedDeparture._id, 1, FIXED_NOW);

  const frozenFare = await ctx.request<ErrorBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { fareAmount: 600 },
  });
  assert.equal(frozenFare.status, 409);
  assert.equal(frozenFare.body.error.code, 'RECORD_FROZEN');

  const frozenTiming = await ctx.request<ErrorBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { departureTimeOfDay: '20:00' },
  });
  assert.equal(frozenTiming.status, 409);
  assert.equal(frozenTiming.body.error.code, 'RECORD_FROZEN');

  const deactivate = await ctx.request<ScheduleBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { active: false },
  });
  assert.equal(deactivate.status, 200);
  assert.equal(deactivate.body.active, false);

  const invalidPatch = await ctx.request<ErrorBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { operatingDays: [] },
  });
  assert.equal(invalidPatch.status, 422);
});

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

test('search returns ordered journey summaries with Dhaka time conversion and pagination', async () => {
  const path = searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY });
  const res = await ctx.request<SearchBody>(path);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
  assert.deepEqual(res.body.pagination, { page: 1, limit: 20, total: 1, hasMore: false });
  assert.deepEqual(res.body.window, { from: TODAY, to: '2027-01-14' });

  const departure = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  assert.deepEqual(res.body.data[0], {
    id: departure._id.toHexString(),
    trainName: 'Subarna Express',
    trainNumber: '701',
    origin: 'Dhaka',
    destination: 'Chattogram',
    departureAt: '2026-12-15T12:00:00.000Z',
    arrivalAt: '2026-12-15T17:00:00.000Z',
    durationMin: 300,
    fareAmount: 450.5,
    currency: 'BDT',
    seatsAvailable: 100,
  });

  // Station can also be resolved by exact case-insensitive name or id.
  const byName = await ctx.request<SearchBody>(
    searchPath({ origin: 'Dhaka', destination: 'chattogram', date: TODAY }),
  );
  assert.equal(byName.status, 200);
  assert.equal(byName.body.data.length, 1);

  const byId = await ctx.request<SearchBody>(
    searchPath({
      origin: base.dhaka._id.toHexString(),
      destination: base.chattogram._id.toHexString(),
      date: TODAY,
    }),
  );
  assert.equal(byId.status, 200);
  assert.equal(byId.body.data[0]?.id, departure._id.toHexString());

  // Add two later departures to verify ordering and pagination.
  const second = await createSchedule({
    trainId: base.trainId,
    routeId: base.routeId,
    departureTimeOfDay: '19:00',
    operatingDays: [0, 1, 2, 3, 4, 5, 6],
    fareAmount: 460,
  });
  assert.equal(second.status, 201);
  const third = await createSchedule({
    trainId: base.trainId,
    routeId: base.routeId,
    departureTimeOfDay: '20:00',
    operatingDays: [0, 1, 2, 3, 4, 5, 6],
    fareAmount: 470,
  });
  assert.equal(third.status, 201);

  const pageOne = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY, page: 1, limit: 2 }),
  );
  assert.equal(pageOne.status, 200);
  assert.equal(pageOne.body.pagination.total, 3);
  assert.equal(pageOne.body.pagination.hasMore, true);
  assert.deepEqual(
    pageOne.body.data.map((item) => item.departureAt),
    ['2026-12-15T12:00:00.000Z', '2026-12-15T13:00:00.000Z'],
  );
  assert.deepEqual(
    pageOne.body.data.map((item) => item.fareAmount),
    [450.5, 460],
  );

  const pageTwo = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY, page: 2, limit: 2 }),
  );
  assert.equal(pageTwo.body.data.length, 1);
  assert.equal(pageTwo.body.data[0]?.departureAt, '2026-12-15T14:00:00.000Z');
  assert.equal(pageTwo.body.pagination.hasMore, false);
  assert.equal(pageTwo.body.pagination.total, 3);
});

test('search enforces booking window, input validation, unknown stations and route direction', async () => {
  const outsidePast = await ctx.request<ErrorBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: '2026-12-14' }),
  );
  assert.equal(outsidePast.status, 422);
  assert.equal(outsidePast.body.error.code, 'OUTSIDE_BOOKING_WINDOW');
  assert.deepEqual(outsidePast.body.error.details?.window, {
    from: TODAY,
    to: '2027-01-14',
  });

  const outsideFuture = await ctx.request<ErrorBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: '2027-01-15' }),
  );
  assert.equal(outsideFuture.status, 422);
  assert.equal(outsideFuture.body.error.code, 'OUTSIDE_BOOKING_WINDOW');

  const edgeFuture = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: '2027-01-14' }),
  );
  assert.equal(edgeFuture.status, 200);
  assert.equal(edgeFuture.body.window.to, '2027-01-14');

  const invalidDates = ['2026-02-30', '15-12-2026', 'not-a-date'];
  for (const date of invalidDates) {
    const invalid = await ctx.request<ErrorBody>(
      searchPath({ origin: 'DHK', destination: 'CTG', date }),
    );
    assert.equal(invalid.status, 422, date);
    assert.equal(invalid.body.error.code, 'VALIDATION_FAILED');
  }

  const missingParams = await ctx.request<ErrorBody>(searchPath({ date: TODAY }));
  assert.equal(missingParams.status, 422);
  assert.equal(missingParams.body.error.code, 'VALIDATION_FAILED');

  const invalidPaging = await ctx.request<ErrorBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY, page: 0 }),
  );
  assert.equal(invalidPaging.status, 422);

  const invalidLimit = await ctx.request<ErrorBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY, limit: 101 }),
  );
  assert.equal(invalidLimit.status, 422);

  const sameStation = await ctx.request<ErrorBody>(
    searchPath({ origin: 'DHK', destination: 'Dhaka', date: TODAY }),
  );
  assert.equal(sameStation.status, 422);
  assert.equal(sameStation.body.error.code, 'VALIDATION_FAILED');

  const unknownOrigin = await ctx.request<ErrorBody>(
    searchPath({ origin: 'NOPE', destination: 'CTG', date: TODAY }),
  );
  assert.equal(unknownOrigin.status, 422);
  assert.equal(unknownOrigin.body.error.code, 'VALIDATION_FAILED');

  const inactiveStation = await ctx.request<ErrorBody>(
    searchPath({ origin: 'OLD', destination: 'CTG', date: TODAY }),
  );
  assert.equal(inactiveStation.status, 422);

  const reverse = await ctx.request<SearchBody>(
    searchPath({ origin: 'CTG', destination: 'DHK', date: TODAY }),
  );
  assert.equal(reverse.status, 200);
  assert.deepEqual(reverse.body.data, []);
  assert.equal(reverse.body.pagination.total, 0);
  assert.equal(reverse.body.pagination.hasMore, false);
});

test('search computes intermediate segments, excludes past departures and hidden records', async () => {
  // Comilla -> Chattogram starts 125 minutes after the train leaves Dhaka.
  const segment = await ctx.request<SearchBody>(
    searchPath({ origin: 'CML', destination: 'CTG', date: TODAY }),
  );
  assert.equal(segment.status, 200);
  assert.equal(segment.body.data.length, 1);
  assert.equal(segment.body.data[0]?.origin, 'Comilla');
  assert.equal(segment.body.data[0]?.destination, 'Chattogram');
  assert.equal(segment.body.data[0]?.departureAt, '2026-12-15T14:05:00.000Z');
  assert.equal(segment.body.data[0]?.arrivalAt, '2026-12-15T17:00:00.000Z');
  assert.equal(segment.body.data[0]?.durationMin, 175);

  // A departure whose origin time is already in the past is excluded today.
  const pastSchedule = await createSchedule({
    trainId: base.trainId,
    routeId: base.routeId,
    departureTimeOfDay: '08:00',
    operatingDays: [0, 1, 2, 3, 4, 5, 6],
    fareAmount: 300,
  });
  assert.equal(pastSchedule.status, 201);
  const todaySearch = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.equal(todaySearch.body.data.length, 1);
  assert.equal(todaySearch.body.data[0]?.departureAt, '2026-12-15T12:00:00.000Z');

  const tomorrowSearch = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: '2026-12-16' }),
  );
  assert.equal(tomorrowSearch.body.data.length, 2);
  assert.deepEqual(
    tomorrowSearch.body.data.map((item) => item.departureAt),
    ['2026-12-16T02:00:00.000Z', '2026-12-16T12:00:00.000Z'],
  );

  // Deactivating the train, schedule, or route hides its departures.
  const hideViaTrain = await ctx.request<TrainBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { active: false },
  });
  assert.equal(hideViaTrain.status, 200);
  const afterTrainOff = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.deepEqual(afterTrainOff.body.data, []);
  await ctx.request<TrainBody>(`/operator/trains/${base.trainId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { active: true },
  });

  const hideViaSchedule = await ctx.request<ScheduleBody>(
    `/operator/schedules/${base.scheduleId}`,
    {
      method: 'PATCH',
      token: TOKENS.operatorA,
      body: { active: false },
    },
  );
  assert.equal(hideViaSchedule.body.active, false);
  const afterScheduleOff = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CML', date: TODAY }),
  );
  assert.equal(
    afterScheduleOff.body.data.some((item) => item.departureAt === '2026-12-15T12:00:00.000Z'),
    false,
  );
  await ctx.request<ScheduleBody>(`/operator/schedules/${base.scheduleId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { active: true },
  });

  const hideViaRoute = await ctx.request<RouteBody>(`/operator/routes/${base.routeId}`, {
    method: 'PATCH',
    token: TOKENS.operatorA,
    body: { active: false },
  });
  assert.equal(hideViaRoute.body.active, false);
  const afterRouteOff = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.deepEqual(afterRouteOff.body.data, []);
});

test('search availability treats active holds and sold seats as unavailable but expires holds lazily', async () => {
  const departure = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  ctx.repo.markSeatSold(departure._id, 1, FIXED_NOW);
  ctx.repo.markSeatHeld(departure._id, 2, new Date(FIXED_NOW.getTime() + 10 * 60_000));
  ctx.repo.markSeatHeld(departure._id, 3, new Date(FIXED_NOW.getTime() - 60_000));

  const beforeExpiry = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.equal(beforeExpiry.body.data[0]?.seatsAvailable, 98);

  ctx.setNow(new Date(FIXED_NOW.getTime() + 15 * 60_000));
  const afterExpiry = await ctx.request<SearchBody>(
    searchPath({ origin: 'DHK', destination: 'CTG', date: TODAY }),
  );
  assert.equal(afterExpiry.body.data[0]?.seatsAvailable, 99);
});

// ---------------------------------------------------------------------------
// Departures and seats
// ---------------------------------------------------------------------------

test('departure detail and seat map expose seats, booking cutoff and lazy expiry', async () => {
  const departure = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  const departureId = departure._id.toHexString();
  ctx.repo.markSeatSold(departure._id, 1, FIXED_NOW);
  const activeHoldExpiry = new Date(FIXED_NOW.getTime() + 10 * 60_000);
  ctx.repo.markSeatHeld(departure._id, 2, activeHoldExpiry);
  ctx.repo.markSeatHeld(departure._id, 3, new Date(FIXED_NOW.getTime() - 60_000));

  const detailRes = await ctx.request<DepartureDetailBody>(`/departures/${departureId}`);
  assert.equal(detailRes.status, 200);
  const detail = detailRes.body;
  assert.equal(detail.id, departureId);
  assert.equal(detail.trainName, 'Subarna Express');
  assert.equal(detail.trainNumber, '701');
  assert.equal(detail.origin, 'Dhaka');
  assert.equal(detail.destination, 'Chattogram');
  assert.equal(detail.departureAt, '2026-12-15T12:00:00.000Z');
  assert.equal(detail.arrivalAt, '2026-12-15T17:00:00.000Z');
  assert.equal(detail.durationMin, 300);
  assert.equal(detail.fareAmount, 450.5);
  assert.equal(detail.currency, 'BDT');
  assert.equal(detail.seatsAvailable, 98);
  assert.equal(detail.bookingClosesAt, '2026-12-15T11:45:00.000Z');
  assert.equal(detail.seats.length, 100);
  assert.deepEqual(detail.seats[0], {
    no: 1,
    label: '1',
    state: 'sold',
    holdExpiresAt: null,
    mine: false,
  });
  assert.deepEqual(detail.seats[1], {
    no: 2,
    label: '2',
    state: 'held',
    holdExpiresAt: activeHoldExpiry.toISOString(),
    mine: false,
  });
  assert.deepEqual(detail.seats[2], {
    no: 3,
    label: '3',
    state: 'available',
    holdExpiresAt: null,
    mine: false,
  });
  assert.deepEqual(detail.seats[99], {
    no: 100,
    label: '100',
    state: 'available',
    holdExpiresAt: null,
    mine: false,
  });

  const seatMapRes = await ctx.request<SeatMapBody>(`/departures/${departureId}/seats`);
  assert.equal(seatMapRes.status, 200);
  assert.equal(seatMapRes.body.departureId, departureId);
  assert.equal(seatMapRes.body.availableCount, 98);
  assert.equal(seatMapRes.body.fetchedAt, FIXED_NOW.toISOString());
  assert.equal(seatMapRes.body.seats.length, 100);
  assert.equal(seatMapRes.body.seats[1]?.state, 'held');

  ctx.setNow(new Date(FIXED_NOW.getTime() + 15 * 60_000));
  const expiredDetail = await ctx.request<DepartureDetailBody>(`/departures/${departureId}`);
  assert.equal(expiredDetail.body.seatsAvailable, 99);
  assert.deepEqual(expiredDetail.body.seats[1], {
    no: 2,
    label: '2',
    state: 'available',
    holdExpiresAt: null,
    mine: false,
  });

  const expiredMap = await ctx.request<SeatMapBody>(`/departures/${departureId}/seats`);
  assert.equal(expiredMap.body.availableCount, 99);
  assert.equal(expiredMap.body.seats[1]?.state, 'available');

  const unknownId = new ObjectId().toHexString();
  const missingDetail = await ctx.request<ErrorBody>(`/departures/${unknownId}`);
  assert.equal(missingDetail.status, 404);
  assert.equal(missingDetail.body.error.code, 'NOT_FOUND');
  const missingSeats = await ctx.request<ErrorBody>(`/departures/${unknownId}/seats`);
  assert.equal(missingSeats.status, 404);
  const malformed = await ctx.request<ErrorBody>('/departures/nope');
  assert.equal(malformed.status, 404);
});

test('departure seat count follows train seat capacity and uses 100 for full trains', async () => {
  const departure = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  assert.equal(departure.seats.length, 100);
  assert.deepEqual(
    departure.seats.map((seat) => seat.no),
    Array.from({ length: 100 }, (_, index) => index + 1),
  );

  const smallTrain = await ctx.request<TrainBody>('/operator/trains', {
    method: 'POST',
    token: TOKENS.operatorA,
    body: { number: '820', name: 'Small Train', seatCapacity: 50 },
  });
  assert.equal(smallTrain.status, 201);
  const smallSchedule = await createSchedule({
    trainId: smallTrain.body.id,
    routeId: base.routeId,
    departureTimeOfDay: '21:00',
    operatingDays: [0, 1, 2, 3, 4, 5, 6],
    fareAmount: 200,
  });
  assert.equal(smallSchedule.status, 201);
  const smallDeparture = departureForScheduleDate(
    ctx,
    (smallSchedule.body as ScheduleBody).id,
    TODAY,
  );
  assert.equal(smallDeparture.seats.length, 50);
  const detail = await ctx.request<DepartureDetailBody>(
    `/departures/${smallDeparture._id.toHexString()}`,
  );
  assert.equal(detail.status, 200);
  assert.equal(detail.body.seats.length, 50);
  assert.equal(detail.body.seatsAvailable, 50);
});

// ---------------------------------------------------------------------------
// Operator departures
// ---------------------------------------------------------------------------

test('operator departures show occupancy for owned trains with lazy expiry and admin sees all', async () => {
  const departure = departureForScheduleDate(ctx, base.scheduleId, TODAY);
  ctx.repo.markSeatSold(departure._id, 1, FIXED_NOW);
  ctx.repo.markSeatHeld(departure._id, 2, new Date(FIXED_NOW.getTime() + 10 * 60_000));
  ctx.repo.markSeatHeld(departure._id, 3, new Date(FIXED_NOW.getTime() - 60_000));

  const list = await ctx.request<OperatorDepartureListBody>(`/operator/departures?date=${TODAY}`, {
    token: TOKENS.operatorA,
  });
  assert.equal(list.status, 200);
  assert.equal(list.body.data.length, 1);
  assert.deepEqual(list.body.data[0], {
    id: departure._id.toHexString(),
    trainName: 'Subarna Express',
    departureAt: '2026-12-15T12:00:00.000Z',
    fareAmount: 450.5,
    sold: 1,
    held: 1,
    available: 98,
    status: 'scheduled',
  });

  ctx.setNow(new Date(FIXED_NOW.getTime() + 15 * 60_000));
  const afterExpiry = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}`,
    { token: TOKENS.operatorA },
  );
  assert.equal(afterExpiry.body.data[0]?.held, 0);
  assert.equal(afterExpiry.body.data[0]?.available, 99);
  assert.equal(afterExpiry.body.data[0]?.sold, 1);

  // Add another operator's train/route/schedule for the same date.
  const bTrain = await ctx.request<TrainBody>('/operator/trains', {
    method: 'POST',
    token: TOKENS.operatorB,
    body: { number: '702', name: 'Paharika Express', seatCapacity: 100 },
  });
  assert.equal(bTrain.status, 201);
  const bRoute = await ctx.request<RouteBody>('/operator/routes', {
    method: 'POST',
    token: TOKENS.operatorB,
    body: {
      code: 'B-DHK-CTG',
      name: 'Operator B Route',
      stops: baseRouteStops(base.dhaka, base.comilla, base.chattogram),
    },
  });
  assert.equal(bRoute.status, 201);
  const bSchedule = await createSchedule(
    {
      trainId: bTrain.body.id,
      routeId: bRoute.body.id,
      departureTimeOfDay: '18:30',
      operatingDays: [0, 1, 2, 3, 4, 5, 6],
      fareAmount: 500,
    },
    TOKENS.operatorB,
  );
  assert.equal(bSchedule.status, 201);

  const operatorAList = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}`,
    { token: TOKENS.operatorA },
  );
  assert.deepEqual(
    operatorAList.body.data.map((item) => item.trainName),
    ['Subarna Express'],
  );

  const operatorBList = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}`,
    { token: TOKENS.operatorB },
  );
  assert.deepEqual(
    operatorBList.body.data.map((item) => item.trainName),
    ['Paharika Express'],
  );

  const adminList = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}`,
    { token: TOKENS.admin },
  );
  assert.deepEqual(
    adminList.body.data.map((item) => item.trainName),
    ['Subarna Express', 'Paharika Express'],
  );

  const adminFiltered = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}&trainId=${base.trainId}`,
    { token: TOKENS.admin },
  );
  assert.deepEqual(
    adminFiltered.body.data.map((item) => item.trainName),
    ['Subarna Express'],
  );

  const otherOperatorFilter = await ctx.request<OperatorDepartureListBody>(
    `/operator/departures?date=${TODAY}&trainId=${base.trainId}`,
    { token: TOKENS.operatorB },
  );
  assert.deepEqual(otherOperatorFilter.body.data, []);
});

test('operator departures validate date and trainId query parameters', async () => {
  const missingDate = await ctx.request<ErrorBody>('/operator/departures', {
    token: TOKENS.operatorA,
  });
  assert.equal(missingDate.status, 422);
  assert.equal(missingDate.body.error.code, 'VALIDATION_FAILED');

  const invalidDate = await ctx.request<ErrorBody>('/operator/departures?date=2026-02-30', {
    token: TOKENS.operatorA,
  });
  assert.equal(invalidDate.status, 422);
  assert.equal(invalidDate.body.error.code, 'VALIDATION_FAILED');

  const invalidTrainId = await ctx.request<ErrorBody>(
    `/operator/departures?date=${TODAY}&trainId=not-an-id`,
    { token: TOKENS.operatorA },
  );
  assert.equal(invalidTrainId.status, 422);
  assert.equal(invalidTrainId.body.error.code, 'VALIDATION_FAILED');

  const dateOutsideWindow = await ctx.request<OperatorDepartureListBody>(
    '/operator/departures?date=2027-01-15',
    { token: TOKENS.operatorA },
  );
  assert.equal(dateOutsideWindow.status, 200);
  assert.deepEqual(dateOutsideWindow.body.data, []);
});
