import { cn } from '@/shared/lib/cn';
import { getInitials } from '@/shared/lib/format';

export interface AvatarProps {
  name: string | null | undefined;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizeClasses = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-16 w-16 text-lg',
} as const;

/** Initials-only avatar. User Service has no avatar image field yet. */
export function Avatar({ name, size = 'md', className }: AvatarProps): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-gallery-blue font-semibold text-white shadow-sm',
        sizeClasses[size],
        className,
      )}
    >
      {getInitials(name)}
    </span>
  );
}
