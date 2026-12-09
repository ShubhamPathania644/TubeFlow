import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export function Spinner({ className = 'size-3.5' }: { className?: string }) {
  return <Loader2 className={`animate-spin ${className}`} aria-hidden />;
}

/** Real progress only: renders nothing for null (unknown) values. */
export function ProgressBar({ value, tone = 'accent', className = '' }: { value: number | null; tone?: 'accent' | 'ok' | 'bad'; className?: string }) {
  if (value === null) return null;
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const color = tone === 'ok' ? 'bg-ok' : tone === 'bad' ? 'bg-bad' : 'bg-accent';
  return (
    <div className={`h-1 overflow-hidden rounded-full bg-fg/[0.08] ${className}`} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${color} transition-[width] duration-300`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** For work that is genuinely happening but has no measurable total (e.g. merging). Not a progress estimate. */
export function ActivityBar({ className = '' }: { className?: string }) {
  return (
    <div className={`relative h-1 overflow-hidden rounded-full bg-fg/[0.08] ${className}`} role="progressbar" aria-busy="true" aria-label="Working">
      <div className="absolute inset-y-0 w-1/3 rounded-full bg-accent/70 animate-activity" />
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center animate-fade-in">
      <div className="mb-3 text-faint">{icon}</div>
      <p className="text-[14px] font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-sm text-muted">{children}</div>}
    </div>
  );
}

// ── Toasts ────────────────────────────────────────────────────────────────

type ToastTone = 'info' | 'ok' | 'bad';
interface Toast {
  id: number;
  tone: ToastTone;
  text: string;
}
const ToastCtx = createContext<(text: string, tone?: ToastTone) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (text: string, tone: ToastTone = 'info') => {
      const id = ++seq.current;
      setToasts((t) => [...t.slice(-2), { id, tone, text }]);
      setTimeout(() => dismiss(id), tone === 'bad' ? 7000 : 4000);
    },
    [dismiss],
  );
  const Icon = { info: Info, ok: CheckCircle2, bad: AlertCircle };
  const color = { info: 'text-accent', ok: 'text-ok', bad: 'text-bad' };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2" aria-live="polite">
        {toasts.map((t) => {
          const I = Icon[t.tone];
          return (
            <div key={t.id} data-testid="toast" className="pointer-events-auto flex max-w-[480px] items-start gap-2 rounded-lg border border-line bg-raised px-3 py-2 shadow-[0_8px_24px_rgb(0_0_0/0.14)] animate-toast-in">
              <I className={`mt-px size-4 shrink-0 ${color[t.tone]}`} />
              <span className="text-[12.5px]">{t.text}</span>
              <button type="button" className="ml-1 text-muted hover:text-fg" onClick={() => dismiss(t.id)} aria-label="Dismiss">
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}
