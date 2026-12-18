import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { domainName } from '../domains/domains.schemas.js';

const LOCAL_PART = /^[a-z0-9._%+'-]+$/;

/** Trimmed + lowercased: " Sales@Company.UZ " becomes "sales@company.uz". */
export const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine(
    (v) => {
      const at = v.lastIndexOf('@');
      if (at < 1) return false;
      const local = v.slice(0, at);
      return (
        local.length <= 64 &&
        LOCAL_PART.test(local) &&
        !local.startsWith('.') &&
        !local.endsWith('.') &&
        !local.includes('..') &&
        domainName.safeParse(v.slice(at + 1)).success
      );
    },
    { message: 'Invalid email address' },
  );

const dedupe = (a: string[]) => [...new Set(a)];

/** 1..200 recipients, deduplicated. */
export const gotoList = z.array(emailAddress).min(1).max(200).transform(dedupe);

const publicComment = z.string().trim().max(160);
const idField = z.string().min(1).max(64);

export const createAliasSchema = z.strictObject({
  domainId: idField,
  address: emailAddress,
  goto: gotoList,
  isActive: z.boolean().default(true),
  publicComment: publicComment.optional(),
});
export type CreateAliasInput = z.infer<typeof createAliasSchema>;

export const updateAliasSchema = z
  .strictObject({
    goto: gotoList.optional(),
    isActive: z.boolean().optional(),
    publicComment: publicComment.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });
export type UpdateAliasInput = z.infer<typeof updateAliasSchema>;

export const deleteAliasSchema = z.object({ confirm: z.string().max(300).optional() });

export const listAliasesQuery = paginationQuery.extend({ domainId: idField.optional() });
export type ListAliasesQuery = z.infer<typeof listAliasesQuery>;

export const idParams = z.object({ id: idField });
