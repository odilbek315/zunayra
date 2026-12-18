import type { Role } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { ALL_ACTIONS, can, type Action } from '../../src/modules/authz/permissions.js';

const ADMIN_DENIED: Action[] = ['org:manage', 'security:read', 'backup:manage', 'settings:manage'];
const DOMAIN_ADMIN: Action[] = [
  'domain:read', 'mailbox:read', 'mailbox:write', 'alias:read', 'alias:write', 'monitoring:read', 'statistics:read',
];
const VIEWER: Action[] = ['domain:read', 'mailbox:read', 'alias:read', 'monitoring:read', 'statistics:read'];

const expected = (role: Role, a: Action): boolean =>
  role === 'SUPER_ADMIN' ? true
  : role === 'ADMIN' ? !ADMIN_DENIED.includes(a)
  : role === 'DOMAIN_ADMIN' ? DOMAIN_ADMIN.includes(a)
  : VIEWER.includes(a);

const roles: Role[] = ['SUPER_ADMIN', 'ADMIN', 'DOMAIN_ADMIN', 'VIEWER'];
const cases = roles.flatMap((r) => ALL_ACTIONS.map((a) => [r, a, expected(r, a)] as const));

describe('can()', () => {
  it('covers all 16 actions', () => expect(ALL_ACTIONS).toHaveLength(16));
  it.each(cases)('%s %s -> %s', (role, action, want) => {
    expect(can(role, action)).toBe(want);
  });
});
