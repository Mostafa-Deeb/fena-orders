import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Countdown, formatRemaining } from './Countdown';

describe('formatRemaining', () => {
  it('shows minutes and padded seconds, rounding up, never negative', () => {
    expect(formatRemaining(600_000)).toBe('10:00');
    expect(formatRemaining(65_000)).toBe('1:05');
    expect(formatRemaining(400)).toBe('0:01'); // still payable: don't show 0:00 early
    expect(formatRemaining(-5_000)).toBe('0:00');
  });
});

describe('Countdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('ticks down and asks the page to refetch exactly once at zero', () => {
    const onElapsed = vi.fn();
    render(<Countdown until="2026-12-08T10:00:03Z" onElapsed={onElapsed} />);
    expect(screen.getByRole('timer')).toHaveTextContent('0:03');

    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('timer')).toHaveTextContent('0:02');
    expect(onElapsed).not.toHaveBeenCalled();

    // One second per act(): React renders (and schedules the next tick) between seconds, as in a browser.
    act(() => vi.advanceTimersByTime(1000));
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('timer')).toHaveTextContent('0:00');
    expect(onElapsed).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(5000));
    expect(onElapsed).toHaveBeenCalledTimes(1);
  });

  it('fires at once for a deadline that has already passed', () => {
    const onElapsed = vi.fn();
    render(<Countdown until="2026-12-08T09:59:00Z" onElapsed={onElapsed} />);
    expect(onElapsed).toHaveBeenCalledTimes(1);
  });
});
