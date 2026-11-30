/**
 * A value the engine computes for something on screen (a formatted rate, a diagram's source). `undefined` until the
 * backend answers; asked again when the arguments change.
 */
import { useEffect, useState } from 'react';
import { call } from '../services/api/backend';

export function useBackendValue<T>(method: string, ...args: unknown[]): T | undefined {
  const key = JSON.stringify([method, args]);
  const [state, setState] = useState<{ key: string; value: T } | null>(null);
  useEffect(() => {
    let cancelled = false;
    call<T>(method, ...args).then(
      value => !cancelled && setState({ key, value }),
      e => console.error(`[engine] ${method} failed`, e),
    );
    return () => {
      cancelled = true;
    };
  }, [key]);
  return state?.key === key ? state.value : undefined;
}
