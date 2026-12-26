import { describe, expect, jest, test } from '@jest/globals';

import { buildCalendarFile, DEFAULT_REMINDERS, leadLabel, loadReminderSettings, reminderSummary, remindersFor, saveReminderSettings, stepTime, timeLabel } from '../reminders';
import type { WeeklyPlan } from '../types';

// The phone's storage is backed by a database the test runner does not have.
jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, String(v)), removeItem: (k: string) => void kept.delete(k), clear: () => kept.clear() },
});

const ex = (name: string) => ({ name, sets: 3, reps: 10, startWeightLb: 20, cue: '' });
const plan = {
  weekStart: '2026-10-05',
  source: 'rules',
  rationale: '',
  days: [
    { id: 'day-4', dayOfWeek: 4, title: 'Full body A', exercises: ['a', 'b', 'c', 'd', 'e'].map(ex) },
    { id: 'day-0', dayOfWeek: 0, title: 'Full body A', exercises: ['a', 'b', 'c', 'd', 'e'].map(ex) },
    { id: 'day-2', dayOfWeek: 2, title: 'Full body B; legs, core', exercises: ['a', 'b', 'c', 'd', 'e'].map(ex) },
    { id: 'day-5', dayOfWeek: 5, title: 'Nothing planned', exercises: [] },
  ],
} as unknown as WeeklyPlan;
const six = { startMinute: 18 * 60, leadMinutes: 30 as const };

describe('reminder times', () => {
  test('times read the way people say them', () => {
    expect(timeLabel(0)).toBe('12:00 am');
    expect(timeLabel(6 * 60 + 30)).toBe('6:30 am');
    expect(timeLabel(12 * 60)).toBe('12:00 pm');
    expect(timeLabel(18 * 60)).toBe('6:00 pm');
    expect(timeLabel(-30)).toBe('11:30 pm');
  });
  test('stepping moves a quarter of an hour and wraps round midnight', () => {
    expect(stepTime(18 * 60, 1)).toBe(18 * 60 + 15);
    expect(stepTime(0, -1)).toBe(23 * 60 + 45);
    expect(stepTime(23 * 60 + 45, 1)).toBe(0);
    expect(stepTime(18 * 60 + 7, 1)).toBe(18 * 60 + 15);
  });
  test('lead times', () => {
    expect([0, 15, 30, 60].map((l) => leadLabel(l as 0))).toEqual(['At the start', '15 min before', '30 min before', '1 hour before']);
  });
});

describe('what gets added', () => {
  test('one reminder per day that has a workout, Monday first', () => {
    const list = remindersFor(plan, six);
    expect(list.map((r) => r.dayName)).toEqual(['Monday', 'Wednesday', 'Friday']);
    expect(list[0].title).toBe('Valere: Full body A');
    expect(list[0].alertAt).toBe('5:30 pm');
    expect(list[0].lengthMinutes).toBeGreaterThanOrEqual(20);
  });
  test('an alert before an early workout can fall on the evening before', () => {
    expect(remindersFor(plan, { startMinute: 15, leadMinutes: 60 })[0].alertAt).toBe('11:15 pm');
  });
  test('the summary says it in one line', () => {
    expect(reminderSummary(plan, six)).toBe('Mon, Wed and Fri at 6:00 pm, with an alert 30 min before.');
    expect(reminderSummary(plan, { startMinute: 7 * 60, leadMinutes: 0 })).toBe('Mon, Wed and Fri at 7:00 am, with an alert at the start.');
    expect(reminderSummary(null, six)).toBe('Your plan has no workout days yet.');
  });
  test('no plan, no reminders', () => {
    expect(remindersFor(null, six)).toEqual([]);
  });
});

describe('the calendar file', () => {
  // A Tuesday morning.
  const now = new Date(2026, 9, 6, 9, 0);
  const file = buildCalendarFile(plan, six, now);
  const lines = file.split('\r\n');

  test('is a calendar with one weekly event and one alert per workout day', () => {
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines[lines.length - 2]).toBe('END:VCALENDAR');
    expect(file.endsWith('\r\n')).toBe(true);
    expect(lines.filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(3);
    expect(lines.filter((l) => l === 'END:VEVENT')).toHaveLength(3);
    expect(lines.filter((l) => l === 'BEGIN:VALARM')).toHaveLength(3);
    expect(lines.filter((l) => l.startsWith('RRULE:'))).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO', 'RRULE:FREQ=WEEKLY;BYDAY=WE', 'RRULE:FREQ=WEEKLY;BYDAY=FR']);
    expect(lines.filter((l) => l.startsWith('TRIGGER:'))).toEqual(['TRIGGER:-PT30M', 'TRIGGER:-PT30M', 'TRIGGER:-PT30M']);
  });

  test('each event starts the next time its day comes round, at the chosen time', () => {
    // From Tuesday Oct 6: Monday is Oct 12, Wednesday Oct 7, Friday Oct 9.
    expect(lines.filter((l) => l.startsWith('DTSTART:'))).toEqual(['DTSTART:20261012T180000', 'DTSTART:20261007T180000', 'DTSTART:20261009T180000']);
  });

  test('a workout later today is not pushed a week away', () => {
    const monday = new Date(2026, 9, 5, 9, 0);
    expect(buildCalendarFile(plan, six, monday)).toContain('DTSTART:20261005T180000');
  });

  test('ids stay the same from one file to the next, so re-adding does not double up', () => {
    const again = buildCalendarFile(plan, { startMinute: 7 * 60, leadMinutes: 15 }, new Date(2026, 9, 20, 9, 0));
    const ids = (f: string) => f.split('\r\n').filter((l) => l.startsWith('UID:'));
    expect(ids(again)).toEqual(ids(file));
    expect(new Set(ids(file)).size).toBe(3);
  });

  test('punctuation in a workout name is escaped, and no line is over 75 characters', () => {
    expect(file).toContain('SUMMARY:Valere: Full body B\\; legs\\, core');
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(75);
    expect(lines.some((l) => l.startsWith(' '))).toBe(true);
  });
});

describe('remembering the choice', () => {
  test('saved settings come back, per person', () => {
    kept.clear();
    expect(loadReminderSettings('u1')).toEqual(DEFAULT_REMINDERS);
    saveReminderSettings('u1', { startMinute: 390, leadMinutes: 15 });
    expect(loadReminderSettings('u1')).toEqual({ startMinute: 390, leadMinutes: 15 });
    expect(loadReminderSettings('u2')).toEqual(DEFAULT_REMINDERS);
  });
  test('damaged settings fall back to the defaults', () => {
    kept.set('valere.reminders.u3', '{"startMinute":"soon","leadMinutes":7}');
    expect(loadReminderSettings('u3')).toEqual(DEFAULT_REMINDERS);
    kept.set('valere.reminders.u3', 'not json');
    expect(loadReminderSettings('u3')).toEqual(DEFAULT_REMINDERS);
  });
});
