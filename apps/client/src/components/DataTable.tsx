import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input } from './ui';

export interface Column<T> {
  header: string;
  cell: (row: T) => React.ReactNode;
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  /** Called (debounced) when the search text changes. Omit to hide the search box. */
  onSearch?: (search: string) => void;
  rowKey: (row: T) => string;
}

export function DataTable<T>({ columns, rows, total, page, pageSize, onPageChange, onSearch, rowKey }: Props<T>) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  useEffect(() => {
    if (!onSearch) return;
    const id = setTimeout(() => onSearch(text.trim()), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="space-y-3">
      {onSearch && (
        <div className="relative max-w-xs">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder={t('common.search')} aria-label={t('common.search')} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
      )}
      <div className="glass overflow-x-auto rounded-glass">
        <table className="w-full text-left text-sm">
          <thead className="bg-foreground/5 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c.header} className="px-4 py-3 font-semibold">
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-10 text-center text-muted-foreground">
                  {t('common.empty')}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={rowKey(r)} className="border-t border-border/50 transition-colors hover:bg-foreground/5">
                  {columns.map((c) => (
                    <td key={c.header} className="px-4 py-3">
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{t('common.pageOf', { page, pages, total })}</span>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft size={14} aria-hidden="true" />
            {t('common.previous')}
          </Button>
          <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPageChange(page + 1)}>
            {t('common.next')}
            <ChevronRight size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
