import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, type ErrorCode } from '../../shared/errors/app-error.js';
import { logger } from '../../shared/logger.js';
import { getRequestPath, getTraceId } from './request-context.js';

interface ErrorBody {
  code: ErrorCode;
  message: string;
  traceId: string;
  details?: Record<string, unknown>;
}

function isJsonParseError(error: unknown): boolean {
  return (
    error instanceof SyntaxError &&
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.parse.failed'
  );
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof ZodError) {
    return new AppError(400, 'VALIDATION_FAILED', 'Request validation failed', {
      issues: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  if (isJsonParseError(error)) {
    return new AppError(400, 'VALIDATION_FAILED', 'Request body is not valid JSON');
  }

  if (isDuplicateKeyError(error)) {
    return new AppError(409, 'VALIDATION_FAILED', 'Resource already exists');
  }

  return new AppError(500, 'INTERNAL', 'An unexpected error occurred');
}

/**
 * Central error mapper (AR-28…AR-31): one response envelope, safe messages for
 * clients, full error detail only in server logs.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const traceId = getTraceId(res);
  const appError = toAppError(error);

  const logContext = {
    traceId,
    method: req.method,
    path: getRequestPath(req),
    statusCode: appError.statusCode,
    code: appError.code,
  };

  if (appError.statusCode >= 500) {
    logger.error({ ...logContext, err: error }, 'request_failed');
  } else {
    logger.warn(logContext, 'request_rejected');
  }

  const body: ErrorBody = {
    code: appError.code,
    message: appError.message,
    traceId,
  };

  if (appError.details !== undefined) {
    body.details = appError.details;
  }

  res.status(appError.statusCode).json({ error: body });
};
