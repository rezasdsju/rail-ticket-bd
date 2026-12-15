import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const traceId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

  res.locals.traceId = traceId;
  res.setHeader('x-request-id', traceId);
  next();
}

export function getTraceId(res: Response): string {
  const traceId: unknown = res.locals.traceId;
  return typeof traceId === 'string' ? traceId : 'unknown';
}

/** Returns the request path without query string (queries may contain tokens). */
export function getRequestPath(req: Request): string {
  return req.originalUrl.split('?')[0] ?? req.path;
}
