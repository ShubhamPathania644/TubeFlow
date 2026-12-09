import { forwardRef, type ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:brightness-110 active:brightness-95 shadow-[0_1px_1px_rgb(0_0_0/0.08)]',
  secondary: 'border border-line bg-raised text-fg hover:bg-fg/[0.04] active:bg-fg/[0.07] shadow-[0_1px_1px_rgb(0_0_0/0.04)]',
  ghost: 'text-fg hover:bg-fg/[0.06] active:bg-fg/[0.09]',
  danger: 'text-bad hover:bg-bad/10 active:bg-bad/15',
};
const SIZE: Record<Size, string> = { sm: 'h-6 px-2 text-[12px] gap-1 rounded-[5px]', md: 'h-7 px-3 text-[12.5px] gap-1.5 rounded-md' };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', className = '', type = 'button', ...p }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      {...p}
      className={`inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-[background-color,filter,opacity] duration-100 disabled:pointer-events-none disabled:opacity-40 ${VARIANT[variant]} ${SIZE[size]} ${className}`}
    />
  );
});

export function IconButton({ label, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...p}
      className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-fg/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-40 ${className}`}
    />
  );
}
