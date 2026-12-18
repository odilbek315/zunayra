import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { emailAddress, gotoList } from '../aliases/aliases.schemas.js';

const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(500);
const idField = z.string().min(1).max(64);

export const createDlSchema = z.strictObject({
  domainId: idField,
  name,
  description: description.optional(),
  address: emailAddress,
  members: gotoList,
});
export type CreateDlInput = z.infer<typeof createDlSchema>;

export const updateDlSchema = z
  .strictObject({ name: name.optional(), description: description.optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });
export type UpdateDlInput = z.infer<typeof updateDlSchema>;

const memberArray = z.array(emailAddress).max(200);
export const membersSchema = z
  .strictObject({ add: memberArray.optional(), remove: memberArray.optional() })
  .refine((v) => (v.add?.length ?? 0) + (v.remove?.length ?? 0) > 0, { message: 'Nothing to update' });
export type MembersInput = z.infer<typeof membersSchema>;

export const deleteDlSchema = z.object({ confirm: z.string().max(300).optional() });

export const listDlQuery = paginationQuery.extend({ domainId: idField.optional() });
export type ListDlQuery = z.infer<typeof listDlQuery>;

export const idParams = z.object({ id: idField });
