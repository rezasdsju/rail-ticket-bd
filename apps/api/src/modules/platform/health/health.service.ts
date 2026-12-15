import { pingMongo } from '../../../db/mongo.js';
import { logger } from '../../../shared/logger.js';

export type CheckState = 'up' | 'down';

export interface ReadinessReport {
  ready: boolean;
  checks: {
    mongodb: CheckState;
  };
}

export async function checkReadiness(): Promise<ReadinessReport> {
  try {
    await pingMongo();
    return { ready: true, checks: { mongodb: 'up' } };
  } catch (error) {
    logger.debug({ err: error }, 'mongodb_readiness_ping_failed');
    return { ready: false, checks: { mongodb: 'down' } };
  }
}
