// Due dates are dates, not instants: "2027-03-09" means that calendar day wherever you are. They are kept as
// strings and compared as days, never through a local-time Date, so a time zone cannot move them.

export type DueTone = 'overdue' | 'today' | 'soon' | 'later';

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The local calendar day of `date` as `YYYY-MM-DD` (what "today" means to the person holding the phone). */
export function localIsoDate(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parts(iso: string): [number, number, number] | null {
  const m = ISO_DATE.exec(iso);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function dayNumber([y, m, d]: [number, number, number]): number {
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

function format(iso: [number, number, number], withYear: boolean, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(iso[0], iso[1] - 1, iso[2])));
}

/** How a due date reads next to a task: "Today", "Tomorrow", a weekday this week, or a short date. */
export function dueLabel(due: string, today: string, locale?: string): { text: string; tone: DueTone } {
  const d = parts(due);
  const t = parts(today);
  if (!d || !t) return { text: due, tone: 'later' };
  const diff = dayNumber(d) - dayNumber(t);
  if (diff === 0) return { text: 'Today', tone: 'today' };
  if (diff === 1) return { text: 'Tomorrow', tone: 'soon' };
  if (diff === -1) return { text: 'Yesterday', tone: 'overdue' };
  if (diff < 0) return { text: format(d, d[0] !== t[0], locale), tone: 'overdue' };
  if (diff < 7) {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(d[0], d[1] - 1, d[2])),
    );
    return { text: weekday, tone: 'soon' };
  }
  return { text: format(d, d[0] !== t[0], locale), tone: 'later' };
}
