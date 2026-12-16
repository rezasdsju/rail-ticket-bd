import { MongoClient, type Db, type MongoClientOptions } from 'mongodb';
import { env } from '../config/env.js';
import { logger } from '../shared/logger.js';

let client: MongoClient | null = null;
let connecting: Promise<MongoClient> | null = null;

const mongoOptions: MongoClientOptions = {
  appName: 'rail-ticket-bd-api',
  maxPoolSize: env.MONGODB_MAX_POOL_SIZE,
  minPoolSize: env.MONGODB_MIN_POOL_SIZE,
  serverSelectionTimeoutMS: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
  // AD-5: majority write concern and primary reads on the booking path.
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
};

/**
 * Establishes the shared MongoDB connection. Safe to call concurrently:
 * in-flight connection attempts are shared and failures are not cached.
 */
export async function connectMongo(): Promise<MongoClient> {
  if (client) {
    return client;
  }

  if (connecting) {
    return connecting;
  }

  const candidate = new MongoClient(env.MONGODB_URI, mongoOptions);

  connecting = (async () => {
    try {
      await candidate.connect();

      const hello: Record<string, unknown> = await candidate
        .db(env.MONGODB_DB_NAME)
        .admin()
        .command({ hello: 1 });

      const replicaSet = typeof hello.setName === 'string' ? hello.setName : null;

      if (replicaSet) {
        logger.info({ database: env.MONGODB_DB_NAME, replicaSet }, 'mongodb_connected');
      } else {
        logger.warn({ database: env.MONGODB_DB_NAME }, 'mongodb_connected_without_replica_set');
      }

      client = candidate;
      return candidate;
    } catch (error) {
      await candidate.close().catch(() => undefined);
      throw error;
    } finally {
      connecting = null;
    }
  })();

  return connecting;
}

/** Returns the shared application database handle, connecting if necessary. */
export async function getMongoDb(): Promise<Db> {
  const activeClient = client ?? (await connectMongo());
  return activeClient.db(env.MONGODB_DB_NAME);
}

/**
 * Checks database reachability for readiness probes. If the API started while
 * MongoDB was unavailable, this attempts to establish the connection again.
 */
export async function pingMongo(): Promise<void> {
  const db = await getMongoDb();
  await db.command({ ping: 1 }, { timeoutMS: 2000 });
}

export async function disconnectMongo(): Promise<void> {
  if (connecting) {
    await connecting.catch(() => undefined);
  }

  if (!client) {
    return;
  }

  const activeClient = client;
  client = null;
  await activeClient.close();
  logger.info('mongodb_disconnected');
}
