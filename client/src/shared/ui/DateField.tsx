import {
  forwardRef, useEffect, useId, useImperativeHandle, useRef, useState,
  type InputHTMLAttributes,
} from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/shared/lib/cn';

function dateString(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseDay(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : new Date();
}

/** Keeps the native input as the form value and provides a themed calendar. */
export const DateField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function DateField({ className, type, disabled, readOnly, ...props }, forwardedRef) {
    const input = useRef<HTMLInputElement>(null);
    const container = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const titleId = useId();
    const [open, setOpen] = useState(false);
    const [day, setDay] = useState('');
    const [time, setTime] = useState('00:00');
    const [month, setMonth] = useState(() => new Date());
    const [position, setPosition] = useState({ top: 0, left: 0 });
    useImperativeHandle(forwardedRef, () => input.current!, []);

    useEffect(() => {
      if (!open) return;
      const popup = panel.current;
      if (popup?.showPopover) popup.showPopover();
      function place() {
        const rect = trigger.current?.getBoundingClientRect();
        if (!rect) return;
        const width = Math.min(320, window.innerWidth - 24);
        const height = popup?.offsetHeight || 380;
        const top = rect.bottom + height + 8 <= window.innerHeight
          ? rect.bottom + 8 : Math.max(12, rect.top - height - 8);
        setPosition({ top, left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)) });
      }
      function outside(event: PointerEvent) {
        if (!container.current?.contains(event.target as Node)) setOpen(false);
      }
      function escape(event: KeyboardEvent) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }
      place();
      popup?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
      document.addEventListener('pointerdown', outside);
      document.addEventListener('keydown', escape, true);
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);
      return () => {
        if (popup?.hidePopover && popup.matches(':popover-open')) popup.hidePopover();
        document.removeEventListener('pointerdown', outside);
        document.removeEventListener('keydown', escape, true);
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
      };
    }, [open]);

    function showCalendar() {
      if (open) {
        setOpen(false);
        return;
      }
      const value = input.current?.value ?? '';
      const selected = value.slice(0, 10) || dateString(new Date());
      setDay(selected);
      setTime(value.slice(11, 16) || '00:00');
      setMonth(parseDay(selected));
      setOpen(true);
    }

    function commit(value: string) {
      const element = input.current;
      if (!element) return;
      // Use the native setter so React and form libraries receive the change.
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      setOpen(false);
      trigger.current?.focus();
    }

    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    const start = new Date(year, monthIndex, 1).getDay();
    const days = new Date(year, monthIndex + 1, 0).getDate();
    const min = typeof props.min === 'string' ? props.min : '';
    const max = typeof props.max === 'string' ? props.max : '';
    const valueFor = (date: string, clock: string) => type === 'datetime-local' ? `${date}T${clock}` : date;
    const valid = (date: string, clock: string) => {
      const value = valueFor(date, clock);
      return (!min || value >= min) && (!max || value <= max);
    };
    const validDay = (date: string) => (!min || date >= min.slice(0, 10)) && (!max || date <= max.slice(0, 10));

    return (
      <div ref={container} className="relative">
        <input {...props} ref={input} type={type} disabled={disabled} readOnly={readOnly}
          className={cn(className, 'gallery-date-input pr-12')} />
        <button ref={trigger} type="button" disabled={disabled || readOnly}
          aria-label="Open calendar" aria-expanded={open} aria-haspopup="dialog"
          onClick={showCalendar}
          className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100 disabled:opacity-50">
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
        </button>
        {open ? (
          <div ref={panel} popover={typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype ? 'manual' : undefined} role="dialog" aria-labelledby={titleId}
            className="gallery-calendar fixed z-[70] m-0 w-[min(320px,calc(100vw-24px))] rounded-[1.75rem] border border-gallery-border bg-white p-4 text-slate-900 shadow-gallery"
            style={position}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <button type="button" aria-label="Previous month"
                className="rounded-xl p-2 text-brand-700 hover:bg-brand-50"
                onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}>
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <span id={titleId} className="text-sm font-semibold" aria-live="polite">
                {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </span>
              <button type="button" aria-label="Next month"
                className="rounded-xl p-2 text-brand-700 hover:bg-brand-50"
                onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}>
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((label) => (
                <span key={label} className="py-1 text-xs font-medium text-slate-500">{label}</span>
              ))}
              {Array.from({ length: start }, (_, index) => <span key={`blank-${index}`} />)}
              {Array.from({ length: days }, (_, index) => {
                const date = new Date(year, monthIndex, index + 1);
                const value = dateString(date);
                return (
                  <button key={value} type="button" aria-pressed={day === value}
                    aria-label={date.toLocaleDateString(undefined, { dateStyle: 'full' })}
                    disabled={!validDay(value)}
                    className={cn('aspect-square rounded-full text-sm hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-30',
                      day === value ? 'bg-brand-700 font-semibold text-white hover:bg-brand-700' : 'text-slate-700')}
                    onClick={() => {
                      setDay(value);
                      if (type === 'date') commit(value);
                    }}>
                    {index + 1}
                  </button>
                );
              })}
            </div>
            {type === 'datetime-local' ? (
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-gallery-border pt-3">
                <label className="text-sm font-medium" htmlFor={`${titleId}-time`}>Time</label>
                <input id={`${titleId}-time`} type="time" value={time}
                  className="rounded-xl border border-gallery-border bg-gallery-background px-3 py-2 text-sm"
                  onChange={(event) => setTime(event.target.value)} />
              </div>
            ) : null}
            <div className="mt-4 flex justify-end gap-2 border-t border-gallery-border pt-3">
              {!props.required ? (
                <button type="button" className="rounded-xl px-3 py-2 text-sm text-slate-600 hover:bg-slate-100"
                  onClick={() => commit('')}>Clear</button>
              ) : null}
              {type === 'datetime-local' ? (
                <button type="button" disabled={!time || !valid(day, time)}
                  className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  onClick={() => commit(valueFor(day, time))}>Done</button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  },
);
