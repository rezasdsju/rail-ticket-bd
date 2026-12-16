import type { SessionLookup, SessionRepository } from '../../src/modules/auth/public.js';
import { hashSessionToken } from '../../src/modules/auth/public.js';

export class InMemorySessionRepository implements SessionRepository {
  private readonly lookups = new Map<string, SessionLookup>();

  addToken(token: string, lookup: SessionLookup): void {
    this.lookups.set(hashSessionToken(token), lookup);
  }

  async findActorByTokenHash(tokenHash: string, _now: Date): Promise<SessionLookup> {
    return this.lookups.get(tokenHash) ?? { kind: 'none' };
  }
}
