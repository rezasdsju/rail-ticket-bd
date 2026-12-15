/**
 * Stable machine error codes matching docs/openapi.yaml ErrorEnvelope.
 * Modules must surface domain failures as AppError with the appropriate code
 * and HTTP status; handlers never format errors themselves (AR-28).
 */
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'SEAT_UNAVAILABLE'
  | 'HOLD_EXPIRED'
  | 'BOOKING_NOT_PAYABLE'
  | 'PAYMENT_ALREADY_IN_FLIGHT'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'OUTSIDE_BOOKING_WINDOW'
  | 'DEPARTURE_PASSED'
  | 'CAPACITY_BELOW_ALLOCATED'
  | 'RECORD_FROZEN'
  | 'LAST_ADMIN'
  | 'EMAIL_TAKEN'
  | 'TOKEN_INVALID'
  | 'ACCOUNT_SUSPENDED'
  | 'RATE_LIMITED'
  | 'GATEWAY_UNAVAILABLE'
  | 'INTERNAL';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, AppError);
  }
}
