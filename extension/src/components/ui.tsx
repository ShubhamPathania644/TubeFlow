import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { HelperStatus } from '../types/messages.ts';

export function Card({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        <div className="flex items-center gap-2">{actions}</div>
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Button({ variant = 'secondary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' }) {
  const base = 'inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-1';
  const look =
    variant === 'primary'
      ? 'bg-accent text-white hover:bg-accent/90'
      : 'border border-line bg-surface hover:bg-fg/5 shadow-[0_1px_1px_rgb(0_0_0/0.04)]';
  return <button {...p} className={`${base} ${look} ${className}`} />;
}

const DOT: Record<HelperStatus['state'], string> = {
  connected: 'bg-ok',
  connecting: 'bg-warn animate-pulse',
  disconnected: 'bg-muted',
  error: 'bg-bad',
};
const LABEL: Record<HelperStatus['state'], string> = {
  connected: 'Helper connected',
  connecting: 'Connecting…',
  disconnected: 'Helper idle',
  error: 'Helper unavailable',
};

export function HelperBadge({ status }: { status: HelperStatus | null }) {
  const s = status?.state ?? 'connecting';
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-muted" data-testid="helper-badge" data-state={s}>
      <span className={`size-2 rounded-full ${DOT[s]}`} />
      {LABEL[s]}
    </span>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return <img src="/icons/128.png" width={size} height={size} alt="" className="rounded-[22%]" />;
}
