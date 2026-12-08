import { useEffect, useRef, useState } from 'react';

/** Milliseconds left -> "9:05". Never negative. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Time left to pay. Display only: the server decides when the order expires. At zero it calls `onElapsed`
 * once so the page can ask the API for the real status, instead of deciding "expired" on its own.
 */
export function Countdown({ until, from, onElapsed }: { until: string; from?: string; onElapsed: () => void }) {
  const deadline = new Date(until).getTime();
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef(false);
  const remaining = deadline - now;

  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, remaining));
    return () => clearTimeout(timer);
  }, [now, remaining]);

  useEffect(() => {
    if (remaining <= 0 && !fired.current) {
      fired.current = true;
      onElapsed();
    }
  }, [remaining, onElapsed]);

  const timer = (
    <span className={`countdown${remaining < 120_000 ? ' is-urgent' : ''}`} role="timer" aria-live="off">
      {formatRemaining(remaining)}
    </span>
  );
  if (!from) return timer;

  // Optional bar: how much of the time to pay is left (from = when the clock started, e.g. order creation).
  const total = deadline - new Date(from).getTime();
  const left = total > 0 ? Math.min(1, Math.max(0, remaining / total)) : 0;
  return (
    <span className="countdown-wrap">
      {timer}
      <span className="countdown-bar" aria-hidden="true">
        <span className={remaining < 120_000 ? 'is-urgent' : undefined} style={{ width: `${left * 100}%` }} />
      </span>
    </span>
  );
}
