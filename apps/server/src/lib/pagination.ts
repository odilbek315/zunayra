import { z } from 'zod';

/** Global list contract: page (default 1), pageSize (default 20, max 100), optional search. */
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(100).optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuery>;

export const pageArgs = (q: Pick<PaginationQuery, 'page' | 'pageSize'>) => ({
  skip: (q.page - 1) * q.pageSize,
  take: q.pageSize,
});

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const toPage = <T>(items: T[], total: number, q: Pick<PaginationQuery, 'page' | 'pageSize'>): Page<T> => ({
  items,
  total,
  page: q.page,
  pageSize: q.pageSize,
});
