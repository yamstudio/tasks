import { describe, expect, it } from 'vitest';

import { type DayClockEnvironment, msUntilMidnight, watchToday } from './dayClock';

function fakeEnvironment(start: Date) {
  let time = start.getTime();
  const timers: { at: number; fn: () => void }[] = [];
  const returns = new Set<() => void>();
  const env: DayClockEnvironment = {
    now: () => new Date(time),
    setTimer(fn, ms) {
      const timer = { at: time + ms, fn };
      timers.push(timer);
      return () => {
        const index = timers.indexOf(timer);
        if (index >= 0) timers.splice(index, 1);
      };
    },
    onReturn(fn) {
      returns.add(fn);
      return () => returns.delete(fn);
    },
  };
  return {
    env,
    timers,
    returns,
    /** Moves the clock forward and runs the timers that came due. */
    advance(ms: number) {
      time += ms;
      for (const timer of timers.filter((t) => t.at <= time)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.fn();
      }
    },
    /** Moves the clock without running timers, like an app frozen in the background. */
    freeze(ms: number) {
      time += ms;
    },
  };
}

describe('msUntilMidnight', () => {
  it('counts to the next local midnight', () => {
    expect(msUntilMidnight(new Date(2027, 2, 9, 23, 0, 0))).toBe(3_600_000);
    expect(msUntilMidnight(new Date(2027, 2, 9, 0, 0, 0))).toBe(86_400_000);
  });
});

describe('watchToday', () => {
  it('reports the new day just after midnight, and not before', () => {
    const world = fakeEnvironment(new Date(2027, 2, 9, 23, 30, 0));
    const days: string[] = [];
    watchToday((d) => days.push(d), world.env);

    world.advance(29 * 60_000); // 23:59
    expect(days).toEqual([]);
    world.advance(2 * 60_000); // 00:01 the next day
    expect(days).toEqual(['2027-03-10']);
  });

  it('notices a new day when the app comes back after being frozen in the background', () => {
    const world = fakeEnvironment(new Date(2027, 2, 9, 22, 0, 0));
    const days: string[] = [];
    watchToday((d) => days.push(d), world.env);

    world.freeze(30 * 3_600_000); // a day and a bit later, no timer ran
    expect(days).toEqual([]);
    for (const fn of world.returns) fn();
    expect(days).toEqual(['2027-03-11']);
  });

  it('reports nothing when the day has not changed, and stops when asked', () => {
    const world = fakeEnvironment(new Date(2027, 2, 9, 10, 0, 0));
    const days: string[] = [];
    const stop = watchToday((d) => days.push(d), world.env);
    for (const fn of world.returns) fn();
    expect(days).toEqual([]);

    stop();
    expect(world.timers).toHaveLength(0);
    expect(world.returns.size).toBe(0);
  });
});
