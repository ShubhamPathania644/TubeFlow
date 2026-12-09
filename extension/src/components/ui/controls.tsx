import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';

export function Checkbox({ indeterminate, className = '', ...p }: InputHTMLAttributes<HTMLInputElement> & { indeterminate?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate);
  }, [indeterminate]);
  return <input ref={ref} type="checkbox" {...p} className={`size-3.5 shrink-0 cursor-pointer ${className}`} />;
}

export interface SegmentOption<T extends string | number> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  title?: string;
}

/** macOS-style segmented control. `value` may be null to show a mixed selection. */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  size = 'md',
  testId,
}: {
  options: SegmentOption<T>[];
  value: T | null;
  onChange: (v: T) => void;
  label: string;
  size?: 'sm' | 'md';
  testId?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} data-testid={testId} className="inline-flex w-full rounded-[7px] bg-fg/[0.06] p-[2px]">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={`flex-1 rounded-[5px] px-2 font-medium transition-all duration-150 disabled:opacity-35 ${size === 'sm' ? 'h-[22px] text-[11.5px]' : 'h-6 text-[12px]'} ${
              active ? 'bg-raised text-fg shadow-[0_1px_2px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.06)]' : 'text-muted hover:text-fg'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Select({ className = '', children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative inline-flex ${className}`}>
      <select
        {...p}
        className="h-7 w-full cursor-pointer appearance-none rounded-md border border-line bg-raised pl-2.5 pr-7 text-[12.5px] shadow-[0_1px_1px_rgb(0_0_0/0.04)] outline-none focus-visible:border-accent disabled:cursor-default disabled:opacity-40"
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
    </span>
  );
}

export function Switch({ checked, onChange, label, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors duration-150 ${checked ? 'bg-accent' : 'bg-fg/15'}`}
    >
      <span className={`absolute top-[2px] size-[14px] rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-[left] duration-150 ${checked ? 'left-[14px]' : 'left-[2px]'}`} />
    </button>
  );
}

export function TextInput({ className = '', ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...p}
      className={`h-7 rounded-md border border-line bg-raised px-2.5 text-[12.5px] shadow-[inset_0_1px_1px_rgb(0_0_0/0.03)] outline-none transition-colors placeholder:text-faint focus:border-accent ${className}`}
    />
  );
}

export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="inline-flex h-7 items-center overflow-hidden rounded-md border border-line bg-raised shadow-[0_1px_1px_rgb(0_0_0/0.04)]" role="group" aria-label={label}>
      <button type="button" className="h-full w-7 text-muted hover:bg-fg/[0.05] disabled:opacity-30" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label="Decrease">−</button>
      <span className="w-7 text-center tabular-nums" aria-live="polite">{value}</span>
      <button type="button" className="h-full w-7 text-muted hover:bg-fg/[0.05] disabled:opacity-30" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label="Increase">+</button>
    </div>
  );
}
