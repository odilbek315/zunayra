import { createContext, useCallback, useContext, useState } from 'react';

interface Toast {
  id: number;
  kind: 'error' | 'success';
  text: string;
}
const Ctx = createContext<{ toast: (kind: Toast['kind'], text: string) => void }>({ toast: () => {} });
export const useToast = () => useContext(Ctx);

let nextId = 1;
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = nextId++;
    setItems((s) => [...s, { id, kind, text }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <Ctx.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2" role="status" aria-live="polite">
        {items.map((i) => (
          <div
            key={i.id}
            className={`rounded-md border px-4 py-3 text-sm shadow bg-card ${i.kind === 'error' ? 'border-destructive text-destructive' : 'border-border'}`}
          >
            {i.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
