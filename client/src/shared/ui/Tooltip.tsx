import type { ReactNode } from 'react';

/** Lightweight tooltip wrapper using native title plus an accessible description. */
export function Tooltip({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <span className="group relative inline-flex" title={label}>
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow group-hover:block group-focus-within:block"
      >
        {label}
      </span>
    </span>
  );
}
