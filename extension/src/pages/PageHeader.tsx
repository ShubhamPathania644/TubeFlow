import type { ReactNode } from 'react';

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <header className="flex min-h-[64px] items-center gap-4 border-b border-line px-5 py-3">
      <div className="min-w-0">
        <h1 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h1>
        {subtitle && <p className="text-[12px] text-muted">{subtitle}</p>}
      </div>
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </header>
  );
}
