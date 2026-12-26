import { beforeEach, describe, expect, jest, test } from '@jest/globals';

import { awayLabel, canShorten, loadSkipped, LONG_BREAK_DAYS, roughMinutes, shortVersion, skipDay, todayView } from '../today';
import type { PlanDay, WeeklyPlan, WorkoutSession } from '../types';

// The phone's storage is backed by a database the test runner does not have,
// so it is left out and a small one in memory stands in for it.
jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  },
});

// Every date here is built from year, month, day in local time, so the tests
// give the same answer whatever day of the week or time zone they run in.
// Monday 5 October 2026 is the Monday of the test week.
const day = (offset: number, hour = 9) => new Date(2026, 9, 5 + offset, hour);

const ex = (name: string, sets = 3) => ({ name, sets, reps: 10, startWeightLb: 20, cue: '' });
const planDay = (dow: number, title: string): PlanDay => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title,
  exercises: [ex('Goblet squat'), ex('Dumbbell bench press'), ex('Seated cable row'), ex('Romanian deadlift'), ex('Plank')],
});
// Monday, Wednesday, Friday.
const plan: WeeklyPlan = {
  weekStart: '2026-10-05',
  rationale: '',
  source: 'rules',
  days: [planDay(0, 'Full body A'), planDay(2, 'Full body B'), planDay(4, 'Full body A')],
};

let n = 0;
const session = (at: Date, planDayId: string | null = 'day-0', finishedAt: string | null = 'x'): WorkoutSession => ({
  id: `s${++n}`,
  userId: 'u',
  loggedBy: 'u',
  planDayId,
  title: 'Full body',
  startedAt: at.toISOString(),
  finishedAt: finishedAt === null ? null : new Date(at.getTime() + 40 * 60000).toISOString(),
  sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10 }],
});

describe('todayView', () => {
  test('no plan, or a plan with no days, is empty', () => {
    expect(todayView(null, [], day(0)).kind).toBe('empty');
    expect(todayView({ ...plan, days: [] }, [], day(0)).kind).toBe('empty');
  });

  test('first day on a workout day offers that workout', () => {
    const v = todayView(plan, [], day(2));
    expect(v.kind).toBe('first');
    expect(v.day?.id).toBe('day-2');
    expect(v.isToday).toBe(true);
    expect(v.daysAway).toBeNull();
  });

  test('first day on a rest day offers the earliest open workout, and never calls it missed', () => {
    // Tuesday: Monday's workout came and went before the person had the app.
    const v = todayView(plan, [], day(1));
    expect(v.kind).toBe('first');
    expect(v.day?.id).toBe('day-0');
    expect(v.isToday).toBe(false);
    expect(v.missed).toBeNull();
  });

  test('first day at the weekend, with every workout behind it, still starts with the first one', () => {
    const v = todayView(plan, [], day(5));
    expect(v.kind).toBe('first');
    expect(v.day?.id).toBe('day-0');
  });

  test('an unfinished workout does not end the first day', () => {
    expect(todayView(plan, [session(day(0), 'day-0', null)], day(0)).kind).toBe('first');
  });

  test('a workout planned today and not done is today', () => {
    const v = todayView(plan, [session(day(-7))], day(0));
    expect(v.kind).toBe('today');
    expect(v.day?.id).toBe('day-0');
    expect(v.missed).toBeNull();
  });

  test("today's workout finished is done, and names what is next", () => {
    const v = todayView(plan, [session(day(-7)), session(day(0, 7))], day(0, 18));
    expect(v.kind).toBe('done');
    expect(v.next?.id).toBe('day-2');
  });

  test('the last workout of the week done points at the first one of next week', () => {
    const v = todayView(plan, [session(day(-7)), session(day(4, 7), 'day-4')], day(4, 18));
    expect(v.kind).toBe('done');
    expect(v.next?.id).toBe('day-0');
  });

  test('missed Monday, seen on Tuesday, is offered again', () => {
    const v = todayView(plan, [session(day(-7))], day(1));
    expect(v.kind).toBe('missed');
    expect(v.day?.id).toBe('day-0');
    expect(v.isToday).toBe(false);
    expect(v.next?.id).toBe('day-2');
  });

  test("missed Monday, seen on Wednesday, shows Wednesday's workout and mentions Monday's", () => {
    const v = todayView(plan, [session(day(-7))], day(2));
    expect(v.kind).toBe('today');
    expect(v.day?.id).toBe('day-2');
    expect(v.missed?.id).toBe('day-0');
  });

  test('a missed workout the person let go is not offered again', () => {
    const v = todayView(plan, [session(day(-7))], day(1), ['day-0']);
    expect(v.kind).toBe('rest');
    expect(v.day?.id).toBe('day-2');
  });

  test('a missed workout done a day late is not missed', () => {
    // Monday's workout done on Tuesday: Wednesday has nothing to catch up on.
    const v = todayView(plan, [session(day(-7)), session(day(1), 'day-0')], day(2));
    expect(v.kind).toBe('today');
    expect(v.missed).toBeNull();
  });

  test('a day from before the person started training is not missed', () => {
    // First ever workout was Wednesday. On Thursday, Monday is not held against them.
    const v = todayView(plan, [session(day(2), 'day-2')], day(3));
    expect(v.kind).toBe('rest');
    expect(v.day?.id).toBe('day-4');
  });

  test('a plain rest day names the next workout', () => {
    const v = todayView(plan, [session(day(-7)), session(day(0))], day(1));
    expect(v.kind).toBe('rest');
    expect(v.day?.id).toBe('day-2');
  });

  test('rest at the weekend points at Monday', () => {
    const done = [session(day(-7)), session(day(0)), session(day(2), 'day-2'), session(day(4), 'day-4')];
    const v = todayView(plan, done, day(5));
    expect(v.kind).toBe('rest');
    expect(v.day?.id).toBe('day-0');
  });

  test('back after a long break, counted in days', () => {
    const v = todayView(plan, [session(day(-21))], day(0));
    expect(v.kind).toBe('back');
    expect(v.daysAway).toBe(21);
    expect(v.day?.id).toBe('day-0');
    expect(v.isToday).toBe(true);
  });

  test('a long break is never also a missed day', () => {
    // Tuesday, three weeks on: welcome back, not "you missed Monday".
    const v = todayView(plan, [session(day(-21))], day(1));
    expect(v.kind).toBe('back');
    expect(v.missed).toBeNull();
    expect(v.day?.id).toBe('day-0');
  });

  test('one day short of a long break is an ordinary day', () => {
    const v = todayView(plan, [session(day(-(LONG_BREAK_DAYS - 1)))], day(0));
    expect(v.kind).toBe('today');
  });

  test('cardio-only and run-only days are never the missed workout', () => {
    const withWalk: WeeklyPlan = {
      ...plan,
      days: [{ id: 'day-0', dayOfWeek: 0, title: 'Walk', exercises: [], cardio: [{ machine: 'outdoor', name: 'Walk', minutes: 20, cue: '' }] }, plan.days[1], plan.days[2]],
    };
    const v = todayView(withWalk, [session(day(-7), 'day-2')], day(1));
    expect(v.kind).toBe('rest');
  });
});

describe('awayLabel', () => {
  test('weeks, then months', () => {
    expect(awayLabel(14)).toBe('2 weeks');
    expect(awayLabel(20)).toBe('3 weeks');
    expect(awayLabel(45)).toBe('6 weeks');
    expect(awayLabel(70)).toBe('2 months');
    expect(awayLabel(500)).toBe('a year or more');
  });
});

describe('the short version', () => {
  test('keeps the first three moves at two sets, and the day id', () => {
    const short = shortVersion(plan.days[0]);
    expect(short.id).toBe('day-0');
    expect(short.exercises.map((e) => e.name)).toEqual(['Goblet squat', 'Dumbbell bench press', 'Seated cable row']);
    expect(short.exercises.every((e) => e.sets === 2)).toBe(true);
    expect(short.cardio).toBeUndefined();
  });

  test('never adds sets to a move that had fewer', () => {
    const d: PlanDay = { ...plan.days[0], exercises: [ex('Plank', 1), ex('Dead bug', 2)] };
    expect(shortVersion(d).exercises.map((e) => e.sets)).toEqual([1, 2]);
  });

  test('is only offered when it would be shorter', () => {
    expect(canShorten(plan.days[0])).toBe(true);
    expect(canShorten({ exercises: [ex('Plank', 2), ex('Dead bug', 2)] })).toBe(false);
    expect(canShorten({ exercises: [ex('Plank', 3)] })).toBe(true);
  });

  test('is shorter on the clock too', () => {
    expect(roughMinutes(shortVersion(plan.days[0]))).toBeLessThan(roughMinutes(plan.days[0]));
    // 5 moves of 3 sets: 15 sets at 2.5 minutes, plus a minute each to set up, is about 45.
    expect(roughMinutes(plan.days[0])).toBe(45);
    expect(roughMinutes(shortVersion(plan.days[0]))).toBe(20);
  });

  test('counts planned cardio', () => {
    const withWalk = { ...plan.days[0], cardio: [{ machine: 'treadmill' as const, name: 'Incline walk', minutes: 10, cue: '' }] };
    expect(roughMinutes(withWalk)).toBe(55);
  });
});

describe('letting a workout go', () => {
  beforeEach(() => localStorage.clear());

  test('is remembered for the week it was skipped in', () => {
    skipDay('u', 'day-0', day(1));
    skipDay('u', 'day-0', day(1));
    skipDay('u', 'day-2', day(3));
    expect(loadSkipped('u', day(4))).toEqual(['day-0', 'day-2']);
  });

  test('is forgotten the next week, and kept per person', () => {
    skipDay('u', 'day-0', day(1));
    expect(loadSkipped('u', day(8))).toEqual([]);
    expect(loadSkipped('someone-else', day(1))).toEqual([]);
  });

  test('survives a damaged entry', () => {
    localStorage.setItem('valere.skipped.u', '{not json');
    expect(loadSkipped('u', day(1))).toEqual([]);
  });
});
