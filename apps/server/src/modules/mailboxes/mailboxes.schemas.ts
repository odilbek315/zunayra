import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';

/** Messages are fixed strings so a validation error can never echo the password back. */
export const mailboxPassword = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a digit');

const LOCAL_PART = /^[a-z0-9._%+-]+$/;

export const localPart = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(64)
  .regex(LOCAL_PART, 'Invalid mailbox name')
  .refine((v) => !v.startsWith('.') && !v.endsWith('.') && !v.includes('..'), {
    message: 'Mailbox name must not start/end with a dot or contain consecutive dots',
  });

const displayName = z.string().trim().min(1).max(255);
const quotaMiB = z.number().int().min(1).max(10_485_760);

/** quotaMiB is bounded by the domain's maxMailboxQuotaMiB (default: its defaultMailboxQuotaMiB) in the service. */
export const createMailboxSchema = z.strictObject({
  domainId: z.string().min(1).max(64),
  localPart,
  displayName,
  password: mailboxPassword,
  quotaMiB: quotaMiB.optional(),
});
export type CreateMailboxInput = z.infer<typeof createMailboxSchema>;

export const MAILBOX_STATUSES = ['ACTIVE', 'DISABLED', 'LOGIN_DISABLED'] as const;

export const updateMailboxSchema = z
  .strictObject({
    displayName: displayName.optional(),
    quotaMiB: quotaMiB.optional(),
    status: z.enum(MAILBOX_STATUSES).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });
export type UpdateMailboxInput = z.infer<typeof updateMailboxSchema>;

export const resetPasswordSchema = z.strictObject({ password: mailboxPassword });

export const deleteMailboxSchema = z.object({ confirm: z.string().max(300).optional() });

export const listMailboxesQuery = paginationQuery.extend({
  domainId: z.string().min(1).max(64).optional(),
  status: z.enum(MAILBOX_STATUSES).optional(),
});
export type ListMailboxesQuery = z.infer<typeof listMailboxesQuery>;

export const idParams = z.object({ id: z.string().min(1).max(64) });
