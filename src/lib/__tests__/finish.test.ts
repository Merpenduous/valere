import { describe, expect, test } from '@jest/globals';

import { finishSummary, whenLabel } from '../finish';
import type { LoggedSet, WeeklyPlan, WorkoutSession } from '../types';

// Monday 5 October 2026 starts the test week. Local-time dates, so the tests
// do not depend on the day or time zone they run in.
const day = (offset: number, hour = 9) => new Date(2026, 9, 5 + offset, hour);

const planDay = (dow: number) => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title: 'Full body',
  exercises: [
    { name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' },
    { name: 'Plank', sets: 3, reps: 30, timed: true, startWeightLb: null, cue: '' },
  ],
});
const plan: WeeklyPlan = { weekStart: '2026-10-05', rationale: '', source: 'rules', days: [planDay(0), planDay(2), planDay(4)] };

const set = (exercise: string, weightLb: number | null, reps: number, setIndex = 0): LoggedSet => ({ exercise, setIndex, weightLb, reps });
let n = 0;
const session = (at: Date, sets: LoggedSet[], over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: `s${++n}`,
  userId: 'u',
  loggedBy: 'u',
  planDayId: 'day-0',
  title: 'Full body',
  startedAt: at.toISOString(),
  finishedAt: new Date(at.getTime() + 42 * 60000).toISOString(),
  sets,
  ...over,
});

describe('finishSummary', () => {
  test('the first workout ever', () => {
    const s = session(day(0), [set('Goblet squat', 20, 10, 0), set('Goblet squat', 20, 10, 1), set('Plank', null, 30)]);
    const f = finishSummary(s, [s], plan, day(0, 10));
    expect(f.firstEver).toBe(true);
    expect(f.count).toBe(1);
    expect(f.title).toBe('First workout done');
    expect(f.sets).toBe(3);
    expect(f.exercises).toBe(2);
    expect(f.minutes).toBe(42);
    expect(f.week).toEqual({ done: 1, planned: 3 });
    expect(f.wins).toEqual([]);
    expect(f.next?.day.id).toBe('day-2');
    expect(f.next?.label).toBe('Wednesday');
  });

  test('works whether or not the log already holds the workout', () => {
    const s = session(day(0), [set('Goblet squat', 20, 10)]);
    expect(finishSummary(s, [], plan, day(0, 10)).count).toBe(1);
    expect(finishSummary(s, [s], plan, day(0, 10)).count).toBe(1);
  });

  test('beating the log is named, heaviest gain first', () => {
    const before = session(day(-7), [set('Goblet squat', 20, 10), set('Plank', null, 30), set('Lat pulldown', 50, 10)]);
    const s = session(day(0), [set('Goblet squat', 25, 10), set('Plank', null, 40), set('Lat pulldown', 50, 10)]);
    const f = finishSummary(s, [before, s], plan, day(0, 10));
    expect(f.firstEver).toBe(false);
    expect(f.wins).toEqual(['Goblet squat: 25 lb, up 5 lb', 'Plank: 10 more seconds than your best']);
    expect(f.title).toBe('Workout done');
    expect(f.message).toMatch(/beat your own log/);
  });

  test('a later workout is not what today is measured against', () => {
    const s = session(day(0), [set('Goblet squat', 25, 10)]);
    const later = session(day(2), [set('Goblet squat', 20, 10)], { planDayId: 'day-2' });
    expect(finishSummary(s, [s, later], plan, day(3)).wins).toEqual([]);
  });

  test('the last workout of the week says the week is done', () => {
    const a = session(day(0), [set('Goblet squat', 20, 10)]);
    const b = session(day(2), [set('Goblet squat', 20, 10)], { planDayId: 'day-2' });
    const c = session(day(4), [set('Goblet squat', 20, 10)], { planDayId: 'day-4' });
    const f = finishSummary(c, [a, b, c], plan, day(4, 10));
    expect(f.week).toEqual({ done: 3, planned: 3 });
    expect(f.title).toBe('That’s the week done');
    expect(f.next?.day.id).toBe('day-0');
    expect(f.next?.label).toBe('next Monday');
  });

  test('a workout done a day late still points at the right next one', () => {
    // Monday's workout done on Tuesday: next is Wednesday, which is tomorrow.
    const first = session(day(-7), [set('Goblet squat', 20, 10)]);
    const s = session(day(1), [set('Goblet squat', 20, 10)]);
    const f = finishSummary(s, [first, s], plan, day(1, 10));
    expect(f.next?.day.id).toBe('day-2');
    expect(f.next?.label).toBe('tomorrow');
  });

  test('a workout done early does not point back at itself', () => {
    // Wednesday's workout done on Tuesday: next is Friday.
    const first = session(day(-7), [set('Goblet squat', 20, 10)]);
    const s = session(day(1), [set('Goblet squat', 20, 10)], { planDayId: 'day-2' });
    expect(finishSummary(s, [first, s], plan, day(1, 10)).next?.day.id).toBe('day-4');
  });

  test('no end time, no minutes; a one-day plan, no next', () => {
    const s = session(day(0), [set('Goblet squat', 20, 10)], { finishedAt: null });
    const one: WeeklyPlan = { ...plan, days: [planDay(0)] };
    const f = finishSummary(s, [], one, day(0, 10));
    expect(f.minutes).toBeNull();
    expect(f.next).toBeNull();
    expect(finishSummary(s, [], null, day(0, 10)).next).toBeNull();
  });

  test('a very quick workout is still a minute', () => {
    const at = day(0);
    const s = session(at, [set('Goblet squat', 20, 10)], { finishedAt: new Date(at.getTime() + 5000).toISOString() });
    expect(finishSummary(s, [], plan, day(0, 10)).minutes).toBe(1);
  });
});

describe('whenLabel', () => {
  test('tomorrow, later this week, and next week', () => {
    expect(whenLabel(2, day(1))).toBe('tomorrow');
    expect(whenLabel(4, day(1))).toBe('Friday');
    expect(whenLabel(0, day(4))).toBe('next Monday');
    expect(whenLabel(0, day(0))).toBe('next Monday');
    expect(whenLabel(0, day(6))).toBe('tomorrow');
  });
});
