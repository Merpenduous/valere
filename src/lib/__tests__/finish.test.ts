import { describe, expect, it } from '@jest/globals';

import { asksFeel, dislikedTwice, earlyLine, nextUp, pickWin, progressPickFor, whatWasDone, workoutNumber } from '../finish';
import type { LoggedSet, PlanDay, WeeklyPlan, WorkoutSession } from '../types';

// Wednesday 9 December 2026, local time. The week starts Monday the 7th.
const now = new Date(2026, 11, 9, 18, 0);
const on = (month: number, date: number, hour = 17) => new Date(2026, month - 1, date, hour).toISOString();
const sets = (exercise: string, weightLb: number | null, ...reps: number[]): LoggedSet[] =>
  reps.map((r, setIndex) => ({ exercise, setIndex, weightLb, reps: r, effort: null }));
const session = (id: string, startedAt: string, s: LoggedSet[], more: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id,
  userId: 'u',
  loggedBy: 'u',
  planDayId: 'day-2',
  title: 'Full body B',
  startedAt,
  finishedAt: new Date(new Date(startedAt).getTime() + 38 * 60000).toISOString(),
  sets: s,
  ...more,
});
const day = (dow: number, title: string, ...names: string[]): PlanDay => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title,
  exercises: names.map((name) => ({ name, sets: 2, reps: 10, startWeightLb: name === 'Plank' ? null : 20, timed: name === 'Plank' || undefined, cue: '' })),
});
const plan: Pick<WeeklyPlan, 'days'> = {
  days: [day(0, 'Full body A', 'Goblet squat', 'Plank'), day(2, 'Full body B', 'Goblet squat', 'Plank'), day(4, 'Full body A', 'Goblet squat', 'Plank')],
};
const win = (s: WorkoutSession, before: WorkoutSession[], p: Pick<WeeklyPlan, 'days'> | null = plan) => pickWin(s, [...before, s], p, now);

const monday = session('mon', on(12, 7), sets('Goblet squat', 20, 10, 10), { planDayId: 'day-0' });
const partial = (s: LoggedSet[], more?: Partial<WorkoutSession>) => session('today', on(12, 9), s, more);

describe('pickWin', () => {
  it('first ever workout comes before everything else', () => {
    expect(win(partial(sets('Goblet squat', 20, 10)), []).kind).toBe('first');
  });
  it('coming back after 10 days or more', () => {
    const old = (d: number) => session('old', on(11, d), sets('Goblet squat', 15, 10));
    expect(win(partial(sets('Goblet squat', 20, 10)), [old(29)]).kind).toBe('back');
    expect(win(partial(sets('Goblet squat', 20, 10)), [old(30)]).kind).toBe('lift');
  });
  it('a heavier lift, the biggest step up first', () => {
    const before = session('mon', on(12, 7), [...sets('Goblet squat', 20, 10, 10), ...sets('Leg press', 90, 10)]);
    const got = win(partial([...sets('Goblet squat', 25, 8), ...sets('Leg press', 100, 10)]), [before]);
    expect(got).toEqual({ kind: 'lift', text: 'Leg press: 10 lb more than last time.', progressId: 'lift:leg press' });
  });
  it('more reps at the same weight, more bodyweight reps, or a longer hold', () => {
    expect(win(partial(sets('Goblet squat', 20, 12)), [monday]).text).toBe('Goblet squat: 2 more reps at 20 lb than last time.');
    const push = session('mon', on(12, 7), sets('Incline push-up', null, 8, 7));
    expect(win(partial(sets('Incline push-up', null, 9)), [push]).text).toBe('Incline push-up: 1 more rep in a set than last time.');
    const plank = session('mon', on(12, 7), sets('Plank', null, 30));
    expect(win(partial(sets('Plank', null, 35)), [plank]).text).toBe('Plank: you held it 5 seconds longer than last time.');
  });
  it('compares only with the time just before, whatever came earlier', () => {
    const best = session('best', on(12, 4), sets('Goblet squat', 40, 10));
    expect(win(partial(sets('Goblet squat', 25, 5)), [best, monday]).text).toBe('Goblet squat: 5 lb more than last time.');
    expect(win(partial(sets('Goblet squat', 15, 12)), [monday]).kind).not.toBe('lift');
  });
  it('every set on the day, also when a move was swapped part-way', () => {
    const full = [...sets('Goblet squat', 20, 10, 10), ...sets('Plank', null, 30, 30)];
    const before = session('mon', on(12, 7), full, { planDayId: 'day-0' });
    expect(win(partial(full), [before]).text).toBe('You did the whole workout: 4 sets, start to finish.');
    const swapped = [...sets('Goblet squat', 20, 10), ...sets('Leg press', 90, 10), ...sets('Plank', null, 30, 30)];
    expect(win(partial(swapped), [before]).kind).toBe('all_sets');
    // Three sets of one move don't make up for a missing one of another.
    const uneven = [...sets('Goblet squat', 20, 10, 10, 10), ...sets('Plank', null, 30)];
    expect(win(partial(uneven), [before]).kind).not.toBe('all_sets');
  });
  it('a short one', () => {
    expect(win(partial(sets('Goblet squat', 20, 10), { short: true }), [monday]).kind).toBe('short');
  });
  it('the whole plan for the week, then days this week, then showing up', () => {
    const three: Pick<WeeklyPlan, 'days'> = { days: [plan.days[0], plan.days[1]] };
    expect(win(partial(sets('Goblet squat', 20, 10)), [monday], three).text).toBe('That’s everything on your plan this week.');
    expect(win(partial(sets('Goblet squat', 20, 10)), [monday]).text).toBe('You’ve trained on 2 days this week.');
    const lastWeek = session('fri', on(12, 4), sets('Goblet squat', 20, 10));
    expect(win(partial(sets('Goblet squat', 20, 10)), [lastWeek]).kind).toBe('showed_up');
    expect(win(partial(sets('Goblet squat', 20, 10)), [lastWeek], null).kind).toBe('showed_up');
  });
  it('ignores unfinished workouts', () => {
    expect(win(partial(sets('Goblet squat', 20, 10)), [{ ...monday, finishedAt: null }]).kind).toBe('first');
  });
});

describe('whatWasDone', () => {
  it('counts moves, sets and minutes, then the cardio', () => {
    const s = partial([...sets('Goblet squat', 20, 10, 10), ...sets('Plank', null, 30)], { cardio: [{ machine: 'treadmill', durationSec: 720 }] });
    expect(whatWasDone(s)).toEqual(['2 moves', '3 sets', '38 minutes start to finish', 'Treadmill, 12 min']);
  });
  it('leaves the time out when the workout was paused for hours', () => {
    const s = partial(sets('Plank', null, 30), { finishedAt: on(12, 9, 23) });
    expect(whatWasDone(s)).toEqual(['1 move', '1 set']);
  });
});

describe('progressPickFor', () => {
  it('opens the lift that went up, else the first lift, else the cardio', () => {
    const s = partial([...sets('Plank', null, 30), ...sets('DB bench press', 20, 10)]);
    expect(progressPickFor(s, { kind: 'lift', text: '', progressId: 'lift:dumbbell bench press' })).toEqual({ id: 'lift:dumbbell bench press', label: 'DB bench press' });
    expect(progressPickFor(s, { kind: 'first', text: '' })?.id).toBe('lift:plank');
    expect(progressPickFor(partial([], { cardio: [{ machine: 'bike', durationSec: 600 }] }), { kind: 'first', text: '' })?.id).toBe('cardio:bike');
    expect(progressPickFor(partial([]), { kind: 'first', text: '' })).toBeNull();
  });
});

describe('nextUp', () => {
  it('names the next training day after today', () => {
    expect(nextUp(plan, [], now)).toEqual({ when: 'Friday', title: 'Full body A' });
    expect(nextUp(plan, [], new Date(2026, 11, 8, 9))).toEqual({ when: 'Tomorrow', title: 'Full body B' });
  });
  it('skips a day already done early this week, but not the same day next week', () => {
    const early = session('early', on(12, 9), sets('Goblet squat', 20, 10), { planDayId: 'day-4' });
    expect(nextUp(plan, [early], now)?.when).toBe('Monday');
    const only = { days: [plan.days[1]] };
    expect(nextUp(only, [partial(sets('Plank', null, 30))], now)).toEqual({ when: 'Next Wednesday', title: 'Full body B' });
  });
  it('has nothing to say without a plan', () => {
    expect(nextUp(null, [], now)).toBeNull();
    expect(nextUp({ days: [] }, [], now)).toBeNull();
  });
});

describe('the first workouts and how they felt', () => {
  it('counts workouts and reassures for the first three', () => {
    const s = partial([]);
    expect(workoutNumber(s, [monday, s])).toBe(2);
    expect([1, 2, 3].every((n) => earlyLine(n))).toBe(true);
    expect(earlyLine(4)).toBeNull();
  });
  it('asks after the first and then every third', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => asksFeel(n, 'x'))).toEqual([true, false, false, true, false, false, true]);
    // Past what the history can count, it is still about one in three.
    const asked = Array.from({ length: 300 }, (_, i) => asksFeel(200, `id-${i}`)).filter(Boolean).length;
    expect(asked).toBeGreaterThan(50);
    expect(asked).toBeLessThan(150);
  });
  it('notices two “Not really” answers in a row, whatever was not asked in between', () => {
    const a = session('a', on(12, 1), [], { feel: 'bad' });
    const quiet = session('b', on(12, 3), []);
    const c = session('c', on(12, 5), [], { feel: 'bad' });
    expect(dislikedTwice([a, quiet, c])).toBe(true);
    expect(dislikedTwice([a, { ...quiet, feel: 'ok' }, c])).toBe(false);
    expect(dislikedTwice([c])).toBe(false);
  });
});
