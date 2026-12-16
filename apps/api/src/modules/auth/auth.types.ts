import type { Capability, Role } from './capabilities.js';

export type UserStatus = 'pending_verification' | 'active' | 'suspended';

export interface Actor {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: UserStatus;
  capabilities: Capability[];
}

export type SessionLookup =
  { kind: 'none' } | { kind: 'suspended' } | { kind: 'authenticated'; actor: Actor };

export interface SessionRepository {
  findActorByTokenHash(tokenHash: string, now: Date): Promise<SessionLookup>;
}
