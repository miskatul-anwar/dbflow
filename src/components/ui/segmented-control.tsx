import * as React from 'react';

import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

interface Props<T extends string> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onValueChange: (value: T) => void;
  /** Accessible name of the group. */
  label: string;
  id?: string;
  className?: string;
}

/**
 * A pill-shaped single choice (radio group) for two to four short options, such as System / Light / Dark.
 * Arrow keys move the choice, as in a native radio group.
 */
export function SegmentedControl<T extends string>({ value, options, onValueChange, label, id, className }: Props<T>) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (i + delta + options.length) % options.length;
    onValueChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={label}
      data-slot="segmented-control"
      className={cn('inline-flex h-8 items-center gap-0.5 rounded-lg border border-gray-200 bg-gray-100 p-0.5', className)}
    >
      {options.map((o, i) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            ref={el => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onValueChange(o.value)}
            onKeyDown={e => onKeyDown(e, i)}
            className={cn(
              'inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-[color,background-color,box-shadow] duration-150',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400',
              '[&_svg]:size-3.5 [&_svg]:shrink-0',
              checked ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900',
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
