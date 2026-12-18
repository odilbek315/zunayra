import { z } from 'zod';

const name = z.string().trim().min(1).max(100);

export const createOrgSchema = z.object({ name });
export const updateOrgSchema = z
  .object({ name: name.optional(), isActive: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.isActive !== undefined, { message: 'Nothing to update' });
export const deleteOrgSchema = z.object({ confirm: z.string().max(200).optional() });
export const idParams = z.object({ id: z.string().min(1).max(64) });
