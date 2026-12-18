import type { LucideIcon } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { cx } from './cx';

export interface TabItem {
  id: string;
  label: string;
  icon?: LucideIcon;
}

export function Tabs({ tabs, value, onChange, label }: { tabs: TabItem[]; value: string; onChange: (id: string) => void; label?: string }) {
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === value);
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const next = tabs[(n + tabs.length) % tabs.length]!;
    onChange(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className="glass inline-flex max-w-full gap-1 overflow-x-auto rounded-control p-1">
      {tabs.map(({ id, label: l, icon: Icon }) => {
        const active = id === value;
        return (
          <button
            key={id}
            id={`tab-${id}`}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(id)}
            className={cx(
              'focus-ring inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-[0.6rem] px-3.5 py-1.5 text-sm font-medium transition',
              active ? 'bg-primary text-primary-foreground shadow' : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground',
            )}
          >
            {Icon && <Icon size={16} aria-hidden="true" />}
            {l}
          </button>
        );
      })}
    </div>
  );
}
