import type { ZodError, ZodType } from 'zod';
import { AppError } from './errors/app-error.js';

export interface ValidationIssue {
  path: string;
  message: string;
}

export function toValidationIssues(error: ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

/**
 * Parses untrusted input with a Zod schema and surfaces failures through the
 * shared AppError envelope. Catalog contract responses use 422 for validation.
 */
export function parseOrThrow<T>(
  schema: ZodType<T>,
  input: unknown,
  message = 'Request validation failed',
): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(422, 'VALIDATION_FAILED', message, {
      issues: toValidationIssues(result.error),
    });
  }
  return result.data;
}

export function validationError(message: string, issues: ValidationIssue[]): AppError {
  return new AppError(422, 'VALIDATION_FAILED', message, { issues });
}
