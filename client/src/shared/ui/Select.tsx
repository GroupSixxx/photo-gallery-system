import { forwardRef, type SelectHTMLAttributes } from 'react';
import { cn } from '@/shared/lib/cn';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, invalid = false, children, ...props },
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        'gallery-select flex h-11 w-full items-center rounded-2xl border border-gallery-border bg-white px-4 py-0 pr-10 text-sm leading-5 text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25 disabled:cursor-not-allowed disabled:bg-slate-50',
        invalid && 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
});
