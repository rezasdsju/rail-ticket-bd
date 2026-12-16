const DHAKA_OFFSET_MINUTES = 6 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
}

export function parseLocalDateParts(value: string): LocalDateParts | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function isValidDateString(value: string): boolean {
  return parseLocalDateParts(value) !== null;
}

export function isValidTimeOfDay(value: string): boolean {
  return TIME_PATTERN.test(value);
}

export function timeOfDayToMinutes(value: string): number {
  const match = TIME_PATTERN.exec(value);
  if (!match) {
    throw new Error(`Invalid time of day: ${value}`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function partsToUtcMidnight(parts: LocalDateParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

export function formatDhakaDate(date: Date): string {
  const shifted = new Date(date.getTime() + DHAKA_OFFSET_MINUTES * 60_000);
  return shifted.toISOString().slice(0, 10);
}

export function dhakaToday(now: Date): string {
  return formatDhakaDate(now);
}

export function addDaysToDateString(date: string, days: number): string {
  const parts = parseLocalDateParts(date);
  if (!parts) {
    throw new Error(`Invalid date: ${date}`);
  }
  const shifted = new Date(partsToUtcMidnight(parts) + days * DAY_MS);
  return shifted.toISOString().slice(0, 10);
}

export function dateRangeInclusive(from: string, to: string): string[] {
  const dates: string[] = [];
  let current = from;
  while (current <= to) {
    dates.push(current);
    current = addDaysToDateString(current, 1);
  }
  return dates;
}

export function dayOfWeekForDate(date: string): number {
  const parts = parseLocalDateParts(date);
  if (!parts) {
    throw new Error(`Invalid date: ${date}`);
  }
  return new Date(partsToUtcMidnight(parts)).getUTCDay();
}

/**
 * Converts an Asia/Dhaka service date + local HH:mm to a UTC Date (BR-19).
 * Bangladesh has no daylight-saving transitions, so a fixed +06:00 offset is
 * exact for the supported domain.
 */
export function dhakaServiceDateTimeToUtc(date: string, timeOfDay: string): Date {
  const parts = parseLocalDateParts(date);
  const minutes = timeOfDayToMinutes(timeOfDay);
  if (!parts) {
    throw new Error(`Invalid date: ${date}`);
  }

  const localAsUtc = partsToUtcMidnight(parts) + minutes * 60_000;
  return new Date(localAsUtc - DHAKA_OFFSET_MINUTES * 60_000);
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}
