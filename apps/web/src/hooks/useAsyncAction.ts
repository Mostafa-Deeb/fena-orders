import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '../lib/errors';

/**
 * Runs a request from a button: `pending` disables the button while it runs, and an error becomes a
 * message instead of an unhandled rejection. The ref also blocks a second click that lands before React
 * has re-rendered the button as disabled, so a double click can never send two requests.
 */
export function useAsyncAction<Args extends unknown[], R>(action: (...args: Args) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const run = useCallback(
    async (...args: Args): Promise<R | undefined> => {
      if (running.current) return undefined;
      running.current = true;
      setPending(true);
      setError(null);
      try {
        return await action(...args);
      } catch (err) {
        setError(errorMessage(err));
        return undefined;
      } finally {
        running.current = false;
        setPending(false);
      }
    },
    [action],
  );

  return { run, pending, error, setError };
}
