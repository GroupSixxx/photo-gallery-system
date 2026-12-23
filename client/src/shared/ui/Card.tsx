import type { HTMLAttributes } from 'react';
import { cn } from '@/shared/lib/cn';

export const Card = ({ className, ...props }: HTMLAttributes<HTMLDivElement>): React.JSX.Element => (
  <div
    className={cn('rounded-xl border border-slate-200 bg-white shadow-sm', className)}
    {...props}
  />
);

export const CardHeader = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>): React.JSX.Element => (
  <div className={cn('border-b border-slate-100 px-5 py-4', className)} {...props} />
);

export const CardTitle = ({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>): React.JSX.Element => (
  <h2 className={cn('text-base font-semibold text-slate-900', className)} {...props} />
);

export const CardDescription = ({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>): React.JSX.Element => (
  <p className={cn('mt-0.5 text-sm text-slate-500', className)} {...props} />
);

export const CardContent = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>): React.JSX.Element => (
  <div className={cn('px-5 py-4', className)} {...props} />
);

export const CardFooter = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>): React.JSX.Element => (
  <div className={cn('flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-4', className)} {...props} />
);
