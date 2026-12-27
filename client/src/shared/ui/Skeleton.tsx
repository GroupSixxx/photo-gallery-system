import { cn } from '@/shared/lib/cn';

export function Skeleton({ className }: { className?: string }): React.JSX.Element {
  return <div className={cn('animate-pulse rounded-xl bg-brand-50', className)} aria-hidden="true" />;
}

export function SkeletonCard({ lines = 3 }: { lines?: number }): React.JSX.Element {
  return (
    <div className="space-y-3 rounded-3xl border border-gallery-border bg-white p-5" aria-hidden="true">
      <Skeleton className="h-5 w-1/3" />
      {Array.from({ length: lines }).map((_, index) => (
        <Skeleton key={index} className={cn('h-4', index % 2 === 0 ? 'w-full' : 'w-4/5')} />
      ))}
    </div>
  );
}
