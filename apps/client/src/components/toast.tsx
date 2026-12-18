import { CircleAlert, CircleCheck } from 'lucide-react';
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
            className={`glass-strong flex items-start gap-2 rounded-control px-4 py-3 text-sm ${i.kind === 'error' ? 'text-destructive' : 'text-foreground'}`}
          >
            {i.kind === 'error' ? <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> : <CircleCheck size={16} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />}
            <span>{i.text}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
