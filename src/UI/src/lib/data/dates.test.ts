import { describe, expect, it } from 'vitest';

import { dueLabel, localIsoDate } from './dates';

describe('localIsoDate', () => {
  it('uses the local calendar day, not the UTC one', () => {
    expect(localIsoDate(new Date(2027, 2, 9, 23, 59))).toBe('2027-03-09');
    expect(localIsoDate(new Date(2027, 0, 1, 0, 0))).toBe('2027-01-01');
  });
});

describe('dueLabel', () => {
  const today = '2027-03-09'; // a Tuesday

  it('names the days around today', () => {
    expect(dueLabel('2027-03-09', today, 'en-US')).toEqual({ text: 'Today', tone: 'today' });
    expect(dueLabel('2027-03-10', today, 'en-US')).toEqual({ text: 'Tomorrow', tone: 'soon' });
    expect(dueLabel('2027-03-08', today, 'en-US')).toEqual({ text: 'Yesterday', tone: 'overdue' });
  });

  it('uses the weekday for the coming week and a short date after that', () => {
    expect(dueLabel('2027-03-12', today, 'en-US')).toEqual({ text: 'Friday', tone: 'soon' });
    expect(dueLabel('2027-03-20', today, 'en-US')).toEqual({ text: 'Sat, Mar 20', tone: 'later' });
  });

  it('marks older dates overdue and adds the year only when it differs', () => {
    expect(dueLabel('2027-02-01', today, 'en-US')).toEqual({ text: 'Mon, Feb 1', tone: 'overdue' });
    expect(dueLabel('2026-12-24', today, 'en-US')).toEqual({ text: 'Thu, Dec 24, 2026', tone: 'overdue' });
  });

  it('is not moved by month or year boundaries', () => {
    expect(dueLabel('2027-01-01', '2026-12-31', 'en-US').text).toBe('Tomorrow');
    expect(dueLabel('2027-03-01', '2027-02-28', 'en-US').text).toBe('Tomorrow');
  });

  it('shows text that is not a date as it is', () => {
    expect(dueLabel('soon', today)).toEqual({ text: 'soon', tone: 'later' });
  });
});
