import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^[a-z]{2,63}$/;

function isDomainName(v: string): boolean {
  const labels = v.split('.');
  if (labels.length < 2) return false;
  if (!labels.every((l) => LABEL.test(l))) return false;
  return TLD.test(labels[labels.length - 1]!);
}

/** Trimmed + lowercased before any check, so " Company.UZ " becomes "company.uz". */
export const domainName = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .refine(isDomainName, { message: 'Invalid domain name' });

const quotaFields = {
  maxMailboxes: z.number().int().min(1).max(10000),
  maxAliases: z.number().int().min(0).max(10000),
  totalQuotaMiB: z.number().int().min(1).max(10_485_760),
  defaultMailboxQuotaMiB: z.number().int().min(1).max(10_485_760),
  maxMailboxQuotaMiB: z.number().int().min(1).max(10_485_760),
};

export interface QuotaTriple {
  defaultMailboxQuotaMiB: number;
  maxMailboxQuotaMiB: number;
  totalQuotaMiB: number;
}

export const quotasConsistent = (q: QuotaTriple): boolean =>
  q.defaultMailboxQuotaMiB <= q.maxMailboxQuotaMiB && q.maxMailboxQuotaMiB <= q.totalQuotaMiB;

export const QUOTA_MESSAGE = 'Require defaultMailboxQuotaMiB <= maxMailboxQuotaMiB <= totalQuotaMiB';

const description = z.string().trim().max(255);

export const createDomainSchema = z
  .object({
    name: domainName,
    organizationId: z.string().min(1).max(64).optional(),
    description: description.optional(),
    maxMailboxes: quotaFields.maxMailboxes.default(50),
    maxAliases: quotaFields.maxAliases.default(400),
    totalQuotaMiB: quotaFields.totalQuotaMiB.default(10240),
    defaultMailboxQuotaMiB: quotaFields.defaultMailboxQuotaMiB.default(1024),
    maxMailboxQuotaMiB: quotaFields.maxMailboxQuotaMiB.default(5120),
  })
  .refine(quotasConsistent, { message: QUOTA_MESSAGE, path: ['maxMailboxQuotaMiB'] });
export type CreateDomainInput = z.infer<typeof createDomainSchema>;

/** The name is immutable (it is the Mailcow key). Quota consistency is checked against the merged row. */
export const updateDomainSchema = z
  .strictObject({
    description: description.optional(),
    isActive: z.boolean().optional(),
    maxMailboxes: quotaFields.maxMailboxes.optional(),
    maxAliases: quotaFields.maxAliases.optional(),
    totalQuotaMiB: quotaFields.totalQuotaMiB.optional(),
    defaultMailboxQuotaMiB: quotaFields.defaultMailboxQuotaMiB.optional(),
    maxMailboxQuotaMiB: quotaFields.maxMailboxQuotaMiB.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });
export type UpdateDomainInput = z.infer<typeof updateDomainSchema>;

export const deleteDomainSchema = z.object({ confirm: z.string().max(300).optional() });

export const listDomainsQuery = paginationQuery.extend({
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  organizationId: z.string().min(1).max(64).optional(),
});
export type ListDomainsQuery = z.infer<typeof listDomainsQuery>;

export const idParams = z.object({ id: z.string().min(1).max(64) });
