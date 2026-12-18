import { z } from 'zod';
import { passwordPolicy } from '../auth/password.js';

const email = z.string().trim().toLowerCase().email().max(254);
const role = z.enum(['SUPER_ADMIN', 'ADMIN', 'DOMAIN_ADMIN', 'VIEWER']);
const domainIds = z.array(z.string().min(1).max(64)).max(500);

export const createUserSchema = z.object({
  email,
  name: z.string().trim().min(1).max(100),
  password: passwordPolicy,
  role,
  organizationId: z.string().min(1).max(64).optional(),
  domainIds: domainIds.optional(),
});

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    role: role.optional(),
    isActive: z.boolean().optional(),
    domainIds: domainIds.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });

export const deleteUserSchema = z.object({ confirm: z.string().max(254).optional() });
export const idParams = z.object({ id: z.string().min(1).max(64) });
