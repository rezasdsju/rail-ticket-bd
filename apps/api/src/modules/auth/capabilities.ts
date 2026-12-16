export type Role = 'passenger' | 'operator' | 'admin';

export type Capability =
  | 'booking:create'
  | 'booking:read:own'
  | 'catalog:write'
  | 'manifest:read'
  | 'user:manage'
  | 'payment:read'
  | 'exception:resolve'
  | 'audit:read';

/**
 * Single source of truth for role → capability mapping (ARCHITECTURE §4.2).
 * Roles are exclusive (BR-16); admin does not inherit booking:create (RBAC-02).
 */
export const ROLE_CAPABILITIES: Readonly<Record<Role, readonly Capability[]>> = {
  passenger: ['booking:create', 'booking:read:own'],
  operator: ['catalog:write', 'manifest:read'],
  admin: [
    'booking:read:own',
    'catalog:write',
    'manifest:read',
    'user:manage',
    'payment:read',
    'exception:resolve',
    'audit:read',
  ],
};

export function capabilitiesForRole(role: Role): Capability[] {
  return [...ROLE_CAPABILITIES[role]];
}

export function hasCapability(role: Role, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(capability);
}
