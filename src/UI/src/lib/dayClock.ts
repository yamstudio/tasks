import { localIsoDate } from './data/dates';

// An installed app can stay open for days, so "today" must follow the calendar: a timer fires just after local midnight,
// and coming back to the app (a timer may have been frozen while it was in the background) checks again.

export interface DayClockEnvironment {
  now(): Date;
  setTimer(fn: () => void, ms: number): () => void;
  /** Calls `fn` when the app comes back into view; returns how to stop. */
  onReturn(fn: () => void): () => void;
}

const browser: DayClockEnvironment = {
  now: () => new Date(),
  setTimer(fn, ms) {
    const handle = setTimeout(fn, ms);
    return () => clearTimeout(handle);
  },
  onReturn(fn) {
    const onVisible = () => {
      if (document.visibilityState === 'visible') fn();
    };
    document.addEventListener('visibilitychange', onVisible);
    addEventListener('focus', fn);
    addEventListener('pageshow', fn);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      removeEventListener('focus', fn);
      removeEventListener('pageshow', fn);
    };
  },
};

/** Milliseconds from `date` to the next local midnight. */
export function msUntilMidnight(date: Date): number {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return next.getTime() - date.getTime();
}

/** Calls `onChange` with the new day (`YYYY-MM-DD`) whenever the local date changes; returns how to stop. */
export function watchToday(
  onChange: (today: string) => void,
  env: DayClockEnvironment = browser,
): () => void {
  let current = localIsoDate(env.now());
  let cancel = () => {};

  const check = () => {
    cancel();
    const now = env.now();
    const today = localIsoDate(now);
    if (today !== current) {
      current = today;
      onChange(today);
    }
    cancel = env.setTimer(check, msUntilMidnight(now) + 1000); // a second past midnight, so the date has surely changed
  };

  const stopListening = env.onReturn(check);
  check();
  return () => {
    cancel();
    stopListening();
  };
}
