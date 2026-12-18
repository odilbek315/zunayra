import { createContext, useContext, useId } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cx } from './cx';

const base =
  'glass-field focus-ring w-full rounded-control px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground disabled:opacity-60';

const FieldId = createContext<string | undefined>(undefined);

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  const id = useContext(FieldId);
  return <input id={id} className={cx(base, className)} {...p} />;
}
export function Select({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useContext(FieldId);
  return <select id={id} className={cx(base, className)} {...p} />;
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useContext(FieldId);
  return <textarea id={id} className={cx(base, 'min-h-[5rem]', className)} {...p} />;
}
/** Label wrapper (the control goes inside, so the label is associated implicitly). */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <FieldId.Provider value={id}>
      <label htmlFor={id} className="block space-y-1.5 text-sm font-medium">
        <span>{label}</span>
        {children}
        {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
      </label>
    </FieldId.Provider>
  );
}
