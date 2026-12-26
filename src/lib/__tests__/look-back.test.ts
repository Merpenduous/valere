import { describe, expect, test } from '@jest/globals';

import { lookBack } from '../look-back';
import type { LoggedSet, WeeklyPlan, WorkoutSession } from '../types';

// Monday 5 October 2026 is the Monday of "this week" in every test. Dates are
// built in local time so the answers do not depend on when the tests run.
const day = (offset: number, hour = 9) => new Date(2026, 9, 5 + offset, hour);
const now = day(1);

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

const set = (exercise: string, weightLb: number | null, reps: number): LoggedSet => ({ exercise, setIndex: 0, weightLb, reps });
let n = 0;
const session = (at: Date, sets: LoggedSet[], over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: `s${++n}`,
  userId: 'u',
  loggedBy: 'u',
  planDayId: 'day-0',
  title: 'Full body',
  startedAt: at.toISOString(),
  finishedAt: new Date(at.getTime() + 40 * 60000).toISOString(),
  sets,
  ...over,
});

describe('lookBack', () => {
  test('nothing to look back on: no plan, no workouts, or a first week', () => {
    expect(lookBack(null, [], now)).toBeNull();
    expect(lookBack(plan, [], now)).toBeNull();
    expect(lookBack(plan, [session(day(0), [set('Goblet squat', 20, 10)])], now)).toBeNull();
  });

  test('a full week says so', () => {
    const s = [-7, -5, -3].map((d) => session(day(d), [set('Goblet squat', 20, 10)]));
    const lb = lookBack(plan, s, now)!;
    expect(lb.weekStart).toBe('2026-09-28');
    expect(lb.done).toBe(3);
    expect(lb.planned).toBe(3);
    expect(lb.headline).toBe('All 3 workouts done last week.');
    expect(lb.nudge).toMatch(/Same days this week/);
  });

  test('a short week is counted without scolding, and asks for one more', () => {
    const lb = lookBack(plan, [session(day(-7), [set('Goblet squat', 20, 10)])], now)!;
    expect(lb.headline).toBe('1 of 3 workouts done last week.');
    expect(lb.nudge).toBe('Same plan this week. See if you can get 2 in.');
    const two = lookBack(plan, [session(day(-7), [set('Goblet squat', 20, 10)]), session(day(-5), [set('Goblet squat', 20, 10)])], now)!;
    expect(two.nudge).toBe('Same plan this week. See if you can get all 3 in.');
  });

  test('a week with no workouts after earlier ones is a fresh start', () => {
    const lb = lookBack(plan, [session(day(-14), [set('Goblet squat', 20, 10)])], now)!;
    expect(lb.done).toBe(0);
    expect(lb.headline).toBe('No workouts last week. That happens.');
    expect(lb.nudge).toMatch(/fresh start/);
    expect(lb.wins).toEqual([]);
  });

  test('more weight than ever before is a win', () => {
    const s = [session(day(-14), [set('Goblet squat', 20, 10)]), session(day(-7), [set('Goblet squat', 25, 10)])];
    expect(lookBack(plan, s, now)!.wins).toEqual(['Goblet squat: up 5 lb, to 25 lb']);
  });

  test('more reps at the same weight is a win, in seconds for a hold', () => {
    const s = [
      session(day(-14), [set('Plank', null, 30), set('Incline push-up', null, 8)]),
      session(day(-7), [set('Plank', null, 40), set('Incline push-up', null, 9)]),
    ];
    const wins = lookBack(plan, s, now)!.wins;
    expect(wins).toContain('Plank: 10 more seconds, to 40 seconds');
    expect(wins).toContain('Incline push-up: 1 more rep, to 9 reps');
  });

  test('a first-time move, or one that held steady, is not a win', () => {
    const s = [session(day(-14), [set('Goblet squat', 20, 10)]), session(day(-7), [set('Goblet squat', 20, 10), set('Lat pulldown', 50, 10)])];
    expect(lookBack(plan, s, now)!.wins).toEqual([]);
  });

  test('at most three wins, biggest first', () => {
    const before = session(day(-14), [set('A', 100, 10), set('B', 100, 10), set('C', 100, 10), set('D', 100, 10)]);
    const last = session(day(-7), [set('A', 105, 10), set('B', 120, 10), set('C', 110, 10), set('D', 115, 10)]);
    const wins = lookBack(plan, [before, last], now)!.wins;
    expect(wins).toHaveLength(3);
    expect(wins[0]).toMatch(/^B:/);
    expect(wins[1]).toMatch(/^D:/);
    expect(wins[2]).toMatch(/^C:/);
  });

  test("this week's workouts and unfinished ones are left out", () => {
    const s = [
      session(day(-14), [set('Goblet squat', 20, 10)]),
      session(day(-7), [set('Goblet squat', 40, 10)], { finishedAt: null }),
      session(day(0), [set('Goblet squat', 30, 10)]),
    ];
    const lb = lookBack(plan, s, now)!;
    expect(lb.done).toBe(0);
    expect(lb.wins).toEqual([]);
  });

  test('a walk logged on its own is not one of the week’s workouts', () => {
    const walk = session(day(-6), [], { planDayId: null, cardio: [{ machine: 'outdoor', durationSec: 1200 }] });
    const lb = lookBack(plan, [session(day(-7), [set('Goblet squat', 20, 10)]), walk], now)!;
    expect(lb.done).toBe(1);
  });

  test('more workouts than planned reads naturally', () => {
    const s = [-7, -6, -5, -3].map((d) => session(day(d), [set('Goblet squat', 20, 10)]));
    expect(lookBack(plan, s, now)!.headline).toBe('4 workouts done last week.');
  });
});
