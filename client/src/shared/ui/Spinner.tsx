import { Loader2 } from 'lucide-react';
import { cn } from '@/shared/lib/cn';

export interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  label?: string;
}

const sizeClasses = {
  sm: 'h-4 w-4',
  md: 'h-6 w-6',
  lg: 'h-8 w-8',
} as const;

export function Spinner({ size = 'md', className, label = 'Loading' }: SpinnerProps): React.JSX.Element {
  return (
    <span role="status" aria-label={label} className="inline-flex items-center justify-center">
      <Loader2 className={cn('animate-spin text-brand-600', sizeClasses[size], className)} aria-hidden="true" />
    </span>
  );
}

export function FullPageSpinner({ label = 'Loading…' }: { label?: string }): React.JSX.Element {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-sm text-slate-500">
      <Spinner size="lg" label={label} />
      <p>{label}</p>
    </div>
  );
}
