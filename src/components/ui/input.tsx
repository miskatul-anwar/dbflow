import * as React from 'react';
import { Minus, Plus } from 'lucide-react';

import { cn } from '@/lib/utils';

/** shadcn/ui input: the one text field style of the app. */
export function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'h-8 w-full min-w-0 rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 shadow-xs',
        'transition-[color,border-color,box-shadow] duration-150 placeholder:text-gray-500',
        'focus-visible:border-gray-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400/40',
        'disabled:cursor-not-allowed disabled:opacity-50',
        '[&::-webkit-search-cancel-button]:cursor-pointer',
        className,
      )}
      {...props}
    />
  );
}

interface NumberFieldProps extends Omit<React.ComponentProps<'input'>, 'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'> {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}

/** Decimal places of `step`, so 0.05 steps stay 0.85 instead of 0.8500000001. */
function decimals(step: number): number {
  const s = String(step);
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

/**
 * A numeric field with − / + steppers in place of the browser's spin buttons. Typing still works; the steppers clamp
 * to `min` / `max` and round to the precision of `step`.
 */
export function NumberField({ value, onValueChange, min, max, step = 1, className, disabled, id, ...props }: NumberFieldProps) {
  const nudge = (dir: 1 | -1) => {
    const base = Number.isFinite(value) ? value : (min ?? 0);
    let next = Number((base + dir * step).toFixed(decimals(step)));
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    onValueChange(next);
  };
  const stepper =
    'flex h-full w-7 shrink-0 items-center justify-center text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 ' +
    'disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:bg-gray-100';
  return (
    <div
      data-slot="number-field"
      className={cn(
        'inline-flex h-8 w-32 items-stretch overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xs',
        'transition-[border-color,box-shadow] duration-150 focus-within:border-gray-400 focus-within:ring-2 focus-within:ring-gray-400/40',
        disabled && 'opacity-50',
        className,
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        className={stepper}
        aria-label="Decrease"
        disabled={disabled || (min !== undefined && value <= min)}
        onClick={() => nudge(-1)}
      >
        <Minus className="size-3" aria-hidden />
      </button>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={e => onValueChange(Number(e.target.value))}
        className={cn(
          'w-full min-w-0 border-x border-gray-200 bg-transparent px-1.5 text-center font-mono text-xs text-gray-900 outline-none',
          '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
        )}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        className={stepper}
        aria-label="Increase"
        disabled={disabled || (max !== undefined && value >= max)}
        onClick={() => nudge(1)}
      >
        <Plus className="size-3" aria-hidden />
      </button>
    </div>
  );
}
