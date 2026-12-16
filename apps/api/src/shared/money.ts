import { Decimal128 } from 'mongodb';

/**
 * Converts an API money amount to integer cents. Returns null for non-finite,
 * negative, or more-than-two-decimal values (BR-18, NFR-DATA-03).
 */
export function amountToCents(amount: number): number | null {
  if (!Number.isFinite(amount) || amount < 0) {
    return null;
  }

  const scaled = amount * 100;
  const cents = Math.round(scaled);
  if (Math.abs(scaled - cents) > 1e-6) {
    return null;
  }

  return cents;
}

export function centsToDecimal128(cents: number): Decimal128 {
  const whole = Math.trunc(cents / 100);
  const fraction = String(cents % 100).padStart(2, '0');
  return Decimal128.fromString(`${whole}.${fraction}`);
}

export function decimal128ToAmount(value: Decimal128): number {
  return Number(value.toString());
}
