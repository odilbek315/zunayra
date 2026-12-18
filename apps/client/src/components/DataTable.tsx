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
      {onSearch && <Input className="max-w-xs" placeholder={t('common.search')} value={text} onChange={(e) => setText(e.target.value)} />}
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c.header} className="px-3 py-2 font-medium">
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-6 text-center text-muted-foreground">
                  {t('common.empty')}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={rowKey(r)} className="border-t border-border">
                  {columns.map((c) => (
                    <td key={c.header} className="px-3 py-2">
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
          <Button variant="outline" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            {t('common.previous')}
          </Button>
          <Button variant="outline" disabled={page >= pages} onClick={() => onPageChange(page + 1)}>
            {t('common.next')}
          </Button>
        </div>
      </div>
    </div>
  );
}
