import { createHash } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import { getMongoDb } from '../../db/mongo.js';
import { capabilitiesForRole, type Role } from './capabilities.js';
import type { Actor, SessionLookup, SessionRepository, UserStatus } from './auth.types.js';

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface SessionDocument {
  _id: ObjectId;
  tokenHash: string;
  userId: ObjectId;
  expiresAt: Date;
  revokedAt: Date | null;
}

interface UserDocument {
  _id: ObjectId;
  name: string;
  email: string;
  role: Role;
  status: UserStatus;
}

/**
 * Minimal session lookup required to protect catalog/operator routes. Full
 * registration/login/session-rotation features arrive with the auth milestone.
 */
export class MongoSessionRepository implements SessionRepository {
  async findActorByTokenHash(tokenHash: string, now: Date): Promise<SessionLookup> {
    const db = await getMongoDb();

    const session = await db.collection<SessionDocument>('sessions').findOne({
      tokenHash,
      revokedAt: null,
      expiresAt: { $gt: now },
    });

    if (!session) {
      return { kind: 'none' };
    }

    const user = await db.collection<UserDocument>('users').findOne({ _id: session.userId });
    if (!user) {
      return { kind: 'none' };
    }

    if (user.status === 'suspended') {
      return { kind: 'suspended' };
    }

    const actor: Actor = {
      id: user._id.toHexString(),
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      capabilities: capabilitiesForRole(user.role),
    };

    return { kind: 'authenticated', actor };
  }
}
