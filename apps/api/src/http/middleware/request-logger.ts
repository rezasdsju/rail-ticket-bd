import type { NextFunction, Request, Response } from 'express';
import { logger } from '../../shared/logger.js';
import { getRequestPath, getTraceId } from './request-context.js';

/**
 * Emits one structured log event per completed request. Query strings, headers
 * and bodies are intentionally omitted so tokens or PII never reach logs (AR-34).
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();
  const path = getRequestPath(req);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;

    logger.info(
      {
        traceId: getTraceId(res),
        method: req.method,
        path,
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        outcome: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'client_error' : 'ok',
      },
      'http_request_completed',
    );
  });

  next();
}
