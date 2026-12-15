import type { Request, Response } from 'express';
import { getTraceId } from '../../../http/middleware/request-context.js';
import { checkReadiness } from './health.service.js';

export function getLiveness(_req: Request, res: Response): void {
  res.status(200).json({
    status: 'ok',
    service: 'api',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
  });
}

export async function getReadiness(_req: Request, res: Response): Promise<void> {
  const report = await checkReadiness();

  if (report.ready) {
    res.status(200).json({
      status: 'ready',
      checks: report.checks,
    });
    return;
  }

  res.status(503).json({
    status: 'not_ready',
    checks: report.checks,
    traceId: getTraceId(res),
  });
}
