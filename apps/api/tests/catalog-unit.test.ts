import './test-env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128, type Db } from 'mongodb';
import {
  capabilitiesForRole,
  hasCapability,
  ROLE_CAPABILITIES,
} from '../src/modules/auth/public.js';
import { parseOrThrow } from '../src/shared/validation.js';
import {
  CATALOG_INDEX_SPECS,
  ensureCatalogIndexes,
} from '../src/modules/catalog/catalog.indexes.js';
import { scheduleWriteSchema } from '../src/modules/catalog/catalog.schemas.js';
import {
  addDaysToDateString,
  addMinutes,
  dateRangeInclusive,
  dayOfWeekForDate,
  dhakaServiceDateTimeToUtc,
  dhakaToday,
  formatDhakaDate,
  isValidDateString,
  isValidTimeOfDay,
  parseLocalDateParts,
} from '../src/modules/catalog/time.js';
import {
  effectiveSeatState,
  isSeatAvailable,
  summarizeSeatStates,
  toSeatDtos,
} from '../src/modules/inventory/public.js';
import { amountToCents, centsToDecimal128, decimal128ToAmount } from '../src/shared/money.js';

test('money helpers keep exact paisa precision and reject invalid precision', () => {
  assert.equal(amountToCents(450.5), 45050);
  assert.equal(amountToCents(0), 0);
  assert.equal(amountToCents(10.99), 1099);
  assert.equal(amountToCents(10.999), null);
  assert.equal(amountToCents(-1), null);
  assert.equal(amountToCents(Number.POSITIVE_INFINITY), null);
  assert.equal(amountToCents(Number.NaN), null);

  const decimal = centsToDecimal128(45050);
  assert.ok(decimal instanceof Decimal128);
  assert.equal(decimal.toString(), '450.50');
  assert.equal(decimal128ToAmount(decimal), 450.5);
  assert.equal(decimal128ToAmount(centsToDecimal128(0)), 0);
});

test('Dhaka time helpers convert service dates and times at fixed +06:00', () => {
  const utc = dhakaServiceDateTimeToUtc('2026-12-15', '18:00');
  assert.equal(utc.toISOString(), '2026-12-15T12:00:00.000Z');

  // Just after local midnight maps to the previous UTC calendar day.
  const early = dhakaServiceDateTimeToUtc('2026-12-16', '00:30');
  assert.equal(early.toISOString(), '2026-12-15T18:30:00.000Z');

  assert.equal(formatDhakaDate(early), '2026-12-16');
  assert.equal(dhakaToday(new Date('2026-12-15T18:30:00.000Z')), '2026-12-16');
  assert.equal(dhakaToday(new Date('2026-12-15T17:59:59.000Z')), '2026-12-15');

  assert.equal(addMinutes(utc, 125).toISOString(), '2026-12-15T14:05:00.000Z');
  assert.equal(addDaysToDateString('2026-12-15', 30), '2027-01-14');
  assert.equal(addDaysToDateString('2026-12-15', -1), '2026-12-14');
  assert.equal(dayOfWeekForDate('2026-12-15'), 2); // Tuesday

  assert.deepEqual(dateRangeInclusive('2026-12-30', '2027-01-01'), [
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
  ]);
  assert.deepEqual(parseLocalDateParts('2026-12-15'), {
    year: 2026,
    month: 12,
    day: 15,
  });

  assert.equal(isValidDateString('2026-02-28'), true);
  assert.equal(isValidDateString('2026-02-30'), false);
  assert.equal(isValidDateString('2026-2-3'), false);
  assert.equal(isValidTimeOfDay('00:00'), true);
  assert.equal(isValidTimeOfDay('23:59'), true);
  assert.equal(isValidTimeOfDay('24:00'), false);
  assert.equal(isValidTimeOfDay('9:00'), false);
  assert.equal(isValidTimeOfDay('12:60'), false);
});

test('role capability map enforces exclusive roles and catalog write access', () => {
  assert.ok(hasCapability('operator', 'catalog:write'));
  assert.ok(hasCapability('admin', 'catalog:write'));
  assert.equal(hasCapability('passenger', 'catalog:write'), false);
  // Admin does not inherit passenger booking capability (roles are exclusive).
  assert.equal(hasCapability('admin', 'booking:create'), false);
  assert.ok(ROLE_CAPABILITIES.passenger.includes('booking:create'));
  assert.deepEqual(capabilitiesForRole('operator'), ['catalog:write', 'manifest:read']);
});

test('schedule schema rejects invalid operating days and non-100th-paisa fares', () => {
  const valid = {
    trainId: '0123456789abcdef01234567',
    routeId: '0123456789abcdef01234568',
    departureTimeOfDay: '23:45',
    operatingDays: [0, 6],
    fareAmount: 100.25,
  };
  assert.deepEqual(parseOrThrow(scheduleWriteSchema, valid), valid);

  const invalidInputs: unknown[] = [
    { ...valid, operatingDays: [] },
    { ...valid, operatingDays: [0, 0] },
    { ...valid, operatingDays: [7] },
    { ...valid, departureTimeOfDay: '24:00' },
    { ...valid, fareAmount: 0.001 },
    { ...valid, trainId: 'bad' },
  ];
  for (const input of invalidInputs) {
    assert.throws(
      () => parseOrThrow(scheduleWriteSchema, input),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        'statusCode' in error &&
        error.statusCode === 422 &&
        'code' in error &&
        error.code === 'VALIDATION_FAILED',
    );
  }
});

test('seat availability applies lazy expiry and preserves sold seats', () => {
  const now = new Date('2026-12-15T06:00:00.000Z');
  const seats = [
    { no: 1, state: 'available' as const, holdExpiresAt: null },
    {
      no: 2,
      state: 'held' as const,
      holdExpiresAt: new Date(now.getTime() + 60_000),
    },
    {
      no: 3,
      state: 'held' as const,
      holdExpiresAt: new Date(now.getTime() - 1),
    },
    {
      no: 4,
      state: 'sold' as const,
      holdExpiresAt: new Date(now.getTime() - 60_000),
    },
  ];

  assert.equal(effectiveSeatState(seats[0]!, now), 'available');
  assert.equal(effectiveSeatState(seats[1]!, now), 'held');
  assert.equal(effectiveSeatState(seats[2]!, now), 'available');
  assert.equal(effectiveSeatState(seats[3]!, now), 'sold');
  assert.equal(isSeatAvailable(seats[1]!, now), false);
  assert.equal(isSeatAvailable(seats[2]!, now), true);
  assert.equal(isSeatAvailable(seats[3]!, now), false);

  assert.deepEqual(summarizeSeatStates(seats, now), {
    available: 2,
    held: 1,
    sold: 1,
  });

  const dtos = toSeatDtos(seats, now);
  assert.deepEqual(dtos, [
    { no: 1, label: '1', state: 'available', holdExpiresAt: null, mine: false },
    {
      no: 2,
      label: '2',
      state: 'held',
      holdExpiresAt: new Date(now.getTime() + 60_000).toISOString(),
      mine: false,
    },
    { no: 3, label: '3', state: 'available', holdExpiresAt: null, mine: false },
    { no: 4, label: '4', state: 'sold', holdExpiresAt: null, mine: false },
  ]);
});

test('catalog index specs cover required unique, lookup and single-seat-array indexes', () => {
  const indexes = CATALOG_INDEX_SPECS;
  const hasIndex = (
    collection: string,
    expectedKeys: Record<string, number>,
    options: { unique?: boolean } = {},
  ): boolean => {
    const definitions = indexes[collection];
    assert.ok(definitions, `missing index collection ${collection}`);
    return definitions.some((definition) => {
      const key = definition.key;
      if (typeof key === 'string' || key instanceof Map) {
        return false;
      }
      const normalized = Object.fromEntries(
        Object.entries(key as Record<string, unknown>).map(([field, direction]) => [
          field,
          direction,
        ]),
      );
      const keyMatches = JSON.stringify(normalized) === JSON.stringify(expectedKeys);
      const uniqueMatches = (definition.unique ?? false) === (options.unique ?? false);
      return keyMatches && uniqueMatches;
    });
  };

  assert.ok(hasIndex('stations', { code: 1 }, { unique: true }));
  assert.ok(hasIndex('stations', { name: 1 }));
  assert.ok(hasIndex('trains', { number: 1 }, { unique: true }));
  assert.ok(hasIndex('trains', { active: 1 }));
  assert.ok(hasIndex('routes', { code: 1 }, { unique: true }));
  assert.ok(hasIndex('routes', { 'stops.stationId': 1 }));
  assert.ok(hasIndex('schedules', { trainId: 1 }));
  assert.ok(hasIndex('schedules', { routeId: 1 }));
  assert.ok(hasIndex('schedules', { active: 1, validTo: 1 }));
  assert.ok(hasIndex('departures', { scheduleId: 1, serviceDate: 1 }, { unique: true }));
  assert.ok(hasIndex('departures', { departureAt: 1, status: 1 }));
  assert.ok(hasIndex('departures', { trainId: 1, serviceDate: 1 }));
  assert.ok(hasIndex('departures', { 'seats.holdExpiresAt': 1 }));

  // MongoDB forbids compound multikey indexes over two fields of the same array.
  for (const [collection, definitions] of Object.entries(indexes)) {
    for (const definition of definitions) {
      if (typeof definition.key === 'string' || definition.key instanceof Map) {
        continue;
      }
      const fields = Object.keys(definition.key as Record<string, unknown>);
      const seatArrayFields = fields.filter((field) => field.startsWith('seats.'));
      assert.ok(
        seatArrayFields.length <= 1,
        `${collection} has compound index over multiple seat array paths: ${fields.join(', ')}`,
      );
    }
  }
});

test('ensureCatalogIndexes creates every declared index with unique/name options', async () => {
  const created: Array<{
    collection: string;
    key: unknown;
    options: { unique?: boolean; name?: string };
  }> = [];

  const fakeDb = {
    collection(name: string) {
      return {
        createIndex(key: unknown, options: { unique?: boolean; name?: string }) {
          created.push({ collection: name, key, options });
          return Promise.resolve(`${name}_index`);
        },
      };
    },
  } as unknown as Db;

  await ensureCatalogIndexes(fakeDb);

  const expectedCount = Object.values(CATALOG_INDEX_SPECS).reduce(
    (total, definitions) => total + definitions.length,
    0,
  );
  assert.equal(created.length, expectedCount);
  const uniqueDepartureIndex = created.find(
    (entry) =>
      entry.collection === 'departures' && entry.options.name === 'departure_schedule_date_unique',
  );
  assert.ok(uniqueDepartureIndex);
  assert.equal(uniqueDepartureIndex.options.unique, true);
});
