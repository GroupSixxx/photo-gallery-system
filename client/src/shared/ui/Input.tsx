import { forwardRef, type InputHTMLAttributes } from 'react';
import { cn } from '@/shared/lib/cn';
import { DateField } from './DateField';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, invalid = false, ...props },
  ref,
) {
  const classes = cn(
    'block h-12 w-full rounded-2xl border border-gallery-border bg-gallery-background px-4 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500',
    invalid && 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20',
    className,
  );
  if (props.type === 'date' || props.type === 'datetime-local') {
    return <DateField ref={ref} aria-invalid={invalid || undefined} className={classes} {...props} />;
  }
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={classes}
      {...props}
    />
  );
});
