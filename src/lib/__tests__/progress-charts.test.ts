import { describe, expect, it, jest } from '@jest/globals';

import { allMetrics } from '../biometrics';
import { adultByYear } from '../coach';
import { buildProgressIndex } from '../exercise-progress';
import { estimateOneRepMax } from '../one-rep-max';
import {
  amount,
  bestsIn,
  bodyMetrics,
  cardioChart,
  cardioMeasures,
  clockAfterSix,
  countScale,
  dayGrid,
  felt,
  isExtra,
  liftMeasures,
  liftRows,
  muscleSets,
  personalBests,
  setsChart,
  sleepChart,
  sleepScale,
  workoutsChart,
} from '../progress-charts';
import { RANGES, windowFor } from '../progress-range';
import type { SleepEntry } from '../sleep';
import { SAMPLE_PLAN, sampleHistory } from '../testing/progress-sample';
import { changeOver } from '../trend-chart';
import type { CardioEntry, LoggedSet, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));

/** A Tuesday afternoon. */
const NOW = new Date(2026, 11, 29, 14, 30);
let n = 0;
/** A workout `back` days ago. */
function workout(back: number, sets: [string, number | null, number][] = [], more: Partial<WorkoutSession> & { cardio?: CardioEntry[] } = {}): WorkoutSession {
  const at = new Date(2026, 11, 29 - back, 9).toISOString();
  return { id: `w${n++}`, userId: 'me', loggedBy: 'me', planDayId: sets.length ? 'day' : null, title: 'Workout', startedAt: at, finishedAt: at, sets: sets.map(([exercise, weightLb, reps], setIndex): LoggedSet => ({ exercise, weightLb, reps, setIndex })), ...more };
}
const index = (...s: WorkoutSession[]) => buildProgressIndex(s);
const walk = (min: number, distance?: number): CardioEntry => ({ machine: 'other', name: 'Family walk', durationSec: min * 60, ...(distance ? { distance } : {}) });
const run = (min: number, distance: number): CardioEntry => ({ machine: 'outdoor', durationSec: min * 60, distance, run: { kind: 'free', source: 'manual' } });
const FOUR = windowFor('4w', NOW, null);

describe('workouts', () => {
  it('keeps what was logged on the spot, and cardio on its own, apart from the plan’s workouts', () => {
    const s = [workout(0, [['Squat', 50, 5]]), workout(1, [['Push-ups', null, 10]], { extra: true }), workout(2, [], { cardio: [walk(30)] }), workout(3, [], { planDayId: 'day', cardio: [walk(30)] })];
    expect(s.map(isExtra)).toEqual([false, true, true, false]);
    const c = workoutsChart(index(...s), SAMPLE_PLAN, FOUR);
    expect([c.total, c.workouts, c.extras]).toEqual([2, [1, 1], [1, 1]]);
  });
  it('leaves out one that was never finished', () => {
    expect(workoutsChart(index(workout(0, [['Squat', 50, 5]], { finishedAt: null })), null, FOUR).total).toBe(0);
  });
  it('counts only whole weeks as having reached the plan', () => {
    const weeks = [1, 8, 10, 12, 15, 17, 19, 20].map((b) => workout(b, [['Squat', 50, 5]]));
    const c = workoutsChart(index(...weeks), SAMPLE_PLAN, FOUR);
    expect(c.workouts).toEqual([3, 3, 1, 1]);
    expect([c.planned, c.met]).toEqual([3, { weeks: 2, of: 3 }]);
  });
  it('has no line to reach without a plan, by the month, or with runs that count one by one', () => {
    const i = index(workout(1, [['Squat', 50, 5]]));
    expect(workoutsChart(i, null, FOUR).planned).toBeNull();
    expect(workoutsChart(i, SAMPLE_PLAN, windowFor('1y', NOW, null)).planned).toBeNull();
    const running = { days: [{ ...SAMPLE_PLAN.days[0], cardio: [{ machine: 'outdoor' as const, name: 'Run', minutes: 20, cue: '', run: { kind: 'easy' as const, blocks: [{ reps: 1, steps: [{ kind: 'run' as const, seconds: 1200 }] }], week: 1, of: 8 } }] }] };
    expect(workoutsChart(i, running, FOUR).planned).toBeNull();
  });
  it('compares only with a stretch the history covers', () => {
    const recent = [workout(1, [['Squat', 50, 5]]), workout(30, [['Squat', 50, 5]])];
    expect(workoutsChart(index(...recent), null, FOUR).change).toBeNull();
    expect(workoutsChart(index(...recent, workout(80, [['Squat', 50, 5]])), null, FOUR).change).toBe(0);
  });
  it('shows no days from before someone started, and none after today', () => {
    const days = dayGrid(index(workout(1, [['Squat', 50, 5]], { cardio: [walk(20, 1)] }), workout(9, [], { cardio: [walk(20)] })), FOUR).flat();
    expect(days).toHaveLength(28);
    const shown = days.filter((d) => !d.outside);
    expect(shown).toHaveLength(10);
    expect(shown[8]).toMatchObject({ lifted: true, cardio: true, lines: ['Workout: 1 set', 'Family walk · 20 min · 1 mi'] });
    expect(shown.filter((d) => d.lifted || d.cardio)).toHaveLength(2);
  });
});

describe('sets', () => {
  it('adds up weight times reps, and nothing for bodyweight or for holding a weight', () => {
    const c = setsChart(index(workout(1, [['Squat', 50, 10], ['Squat', 60, 5], ['Push-up', null, 12], ['Plank', 25, 60]])), FOUR);
    expect([c.totalSets, c.totalPounds]).toEqual([4, 800]);
  });
  it('puts each exercise in one part, whatever its spelling, and shows the parts left out', () => {
    const parts = muscleSets(index(workout(3, [['DB bench press', 20, 10]]), workout(1, [['Dumbbell bench presses', 20, 10], ['Goblet squat', 20, 10]])), FOUR);
    expect(parts[0]).toEqual({ muscle: 'chest', sets: 2, exercises: [{ name: 'Dumbbell bench presses', sets: 2 }] });
    expect(parts.filter((p) => p.sets === 0).map((p) => p.muscle)).toEqual(['glutes', 'back', 'shoulders', 'arms', 'core']);
    expect(muscleSets(index(workout(60, [['Goblet squat', 20, 10]])), FOUR)).toEqual([]);
  });
  it('counts only the sets that were marked', () => {
    const s = workout(1, [['Squat', 50, 5], ['Squat', 50, 5], ['Squat', 50, 5]]);
    s.sets[0].effort = 'hard';
    s.sets[1].effort = 'right';
    expect(felt(index(s), FOUR)).toEqual({ easy: 0, right: 1, hard: 1, total: 2 });
  });
});

describe('one lift', () => {
  it('uses the same one-rep max math as Starting weight, and says nothing past 12 reps', () => {
    const one = (w: number, reps: number) => liftMeasures(index(workout(1, [['Squat', w, reps]])), 'lift:squat', true)[1].points.map((p) => p.value);
    for (const [w, reps] of [[100, 1], [100, 10], [75, 12]]) expect(one(w, reps)).toEqual([Math.round(estimateOneRepMax(w, reps)!)]);
    expect(one(100, 13)).toEqual([]);
  });
  it('works no max out for a child or without an age', () => {
    const ids = liftMeasures(index(workout(1, [['Squat', 100, 5]])), 'lift:squat', false).map((m) => m.id);
    expect(ids).toEqual(['top', 'total']);
    const now = new Date(2026, 11, 29);
    expect([2015, 2008, 2007, 1980, null, undefined].map((y) => adultByYear(y, now))).toEqual([false, false, true, true, false, false]);
  });
  it('draws the best guess of each workout, not the one from the heaviest set', () => {
    const [top, max, total] = liftMeasures(index(workout(1, [['Squat', 100, 1], ['Squat', 90, 8]]), workout(5, [['Squat', 80, 15]])), 'lift:squat', true);
    expect(top.points.map((p) => p.value)).toEqual([80, 100]);
    expect(max.points.map((p) => p.value)).toEqual([113]);
    expect(max.note).toMatch(/estimate/i);
    expect(total.points.map((p) => p.value)).toEqual([1200, 820]);
  });
  it('has no pounds for a bodyweight move or a hold', () => {
    expect(liftMeasures(index(workout(1, [['Push-up', null, 12], ['Push-up', null, 8]])), 'lift:pushup', true).map((m) => [m.id, m.def.unit, m.points[0].value])).toEqual([['top', 'reps', 12], ['total', 'reps', 20]]);
    expect(liftMeasures(index(workout(1, [['Plank', null, 40]])), 'lift:plank', true).map((m) => m.def.unit)).toEqual(['sec', 'sec']);
    expect(liftMeasures(index(), 'lift:nothing', true)).toEqual([]);
  });
  it('says the change inside the stretch only', () => {
    const i = index(workout(90, [['Squat', 50, 5]]), workout(15, [['Squat', 70, 5]]), workout(1, [['Squat', 80, 5], ['Row', 40, 8]]));
    expect(liftRows(i, FOUR).map((l) => [l.label, l.latest, l.change])).toEqual([['Squat', 80, 10], ['Row', 40, null]]);
  });
});

describe('cardio', () => {
  const s = [workout(1, [], { cardio: [run(30, 3)] }), workout(2, [], { cardio: [walk(40, 2)] }), workout(9, [], { cardio: [walk(20), { machine: 'rower', durationSec: 600, distance: 1609.344 }] })];
  it('adds up time, miles and kinds', () => {
    const c = cardioChart(index(...s), FOUR);
    expect([c.totalSec / 60, c.totalMiles, c.count, c.withDistance]).toEqual([100, 6, 4, 3]);
    expect([c.minutes, c.miles]).toEqual([[30, 40, 30], [1, 2, 3]]);
    expect(c.kinds.map((k) => [k.id, k.label, k.minutes, k.times])).toEqual([
      ['cardio:other~family walk', 'Family walk', 60, 2],
      ['running', 'Running', 30, 1],
      ['cardio:rower', 'Rower', 10, 1],
    ]);
  });
  it('offers only lines there is something for', () => {
    const ids = (id: string) => cardioMeasures(index(...s), id).map((m) => m.id);
    expect(ids('running')).toEqual(['time', 'distance', 'pace']);
    expect(ids('cardio:rower')).toEqual(['time', 'distance']);
    expect(ids('cardio:all')).toEqual(['time']);
    expect(ids('cardio:bike')).toEqual([]);
  });
  it('leaves a pace that can’t be right out of the line', () => {
    const paces = cardioMeasures(index(workout(1, [], { cardio: [run(30, 3)] }), workout(2, [], { cardio: [run(30, 30)] })), 'running').find((m) => m.id === 'pace');
    expect(paces?.points.map((p) => p.value)).toEqual([600]);
  });
});

describe('personal bests', () => {
  it('is only something that beat an earlier mark', () => {
    const i = index(
      workout(50, [['Squat', 50, 5], ['Row', 40, 8]]),
      workout(40, [['Squat', 50, 5]]),
      workout(20, [['Squat', 55, 5]]),
      workout(10, [['Squat', 55, 8]]),
      workout(5, [['Squat', 45, 20]]),
      workout(4, [], { cardio: [run(30, 3)] }),
      workout(3, [], { cardio: [run(29, 3.2)] }),
    );
    const all = personalBests(i);
    expect(all.map((b) => [b.label, b.value, b.was])).toEqual([
      ['Running, farthest', '3.2 mi', '3 mi'],
      ['Squat', '55 lb × 8', '55 lb × 5'],
      ['Squat', '55 lb × 5', '50 lb × 5'],
    ]);
    // Once each, against what stood before the stretch began.
    expect(bestsIn(all, FOUR).map((b) => [b.label, b.value, b.was])).toEqual([
      ['Running, farthest', '3.2 mi', '3 mi'],
      ['Squat', '55 lb × 8', '50 lb × 5'],
    ]);
  });
  it('does not call the first distance logged a best, or the same minutes', () => {
    const i = index(workout(3, [], { cardio: [walk(30)] }), workout(2, [], { cardio: [{ ...walk(30, 2), durationSec: 1810 }] }));
    expect(personalBests(i)).toEqual([]);
  });
});

describe('sleep', () => {
  const night = (back: number, bed: [number, number], wake: [number, number], rested: number | null = null): SleepEntry => {
    const at = (day: number, [h, m]: [number, number]) => new Date(2026, 11, day, h, m).getTime();
    const evening = 29 - back;
    const [b, w] = [at(evening + (bed[0] < 12 ? 1 : 0), bed), at(evening + 1, wake)];
    return { night: `2026-12-${String(evening).padStart(2, '0')}`, bedtime: b, wakeTime: w, minutes: (w - b) / 60_000, source: 'manual', rested };
  };
  it('shows each night with its gaps, up to last night', () => {
    const c = sleepChart([night(1, [23, 0], [7, 0], 4), night(3, [0, 30], [6, 30])], FOUR);
    expect(c.unit).toBe('night');
    expect(c.columns.map((x) => [x.label, x.bed, x.wake, x.minutes])).toEqual([
      ['12/26', 390, 750, 360],
      ['12/27', null, null, null],
      ['12/28', 300, 780, 480],
    ]);
    expect([c.avgMinutes, c.change, c.rested]).toEqual([420, null, { avg: 4, nights: 1 }]);
    expect(sleepScale(c.columns)).toEqual({ low: 240, high: 840, ticks: [240, 360, 480, 600, 720, 840] });
  });
  it('averages by the week further out', () => {
    const c = sleepChart([night(1, [23, 0], [7, 0]), night(3, [0, 30], [6, 30]), night(4, [23, 30], [6, 30])], windowFor('3m', NOW, null));
    expect(c.columns.map((x) => [x.label, x.nights, x.minutes])).toEqual([['12/21', 2, 390], ['12/28', 1, 480]]);
  });
  it('writes clock times', () => {
    expect(clockAfterSix(285)).toMatch(/^10:45\sPM$/);
    expect(clockAfterSix(360, true)).toBe('12a');
  });
});

describe('writing numbers', () => {
  it('shortens big ones and picks round marks', () => {
    expect([999, 1240, 12_345, 123_456].map(amount)).toEqual(['999', '1,240', '12.3k', '123k']);
    expect(countScale([0], 3)).toEqual({ high: 3, ticks: [0, 1, 2, 3] });
    expect(countScale([5])).toEqual({ high: 6, ticks: [0, 2, 4, 6] });
    expect(countScale([118])).toEqual({ high: 150, ticks: [0, 50, 100, 150] });
    for (const v of [1, 7, 13, 44, 99, 101, 750, 8123, 54_321]) {
      const s = countScale([v]);
      expect(s.high).toBeGreaterThanOrEqual(v);
      expect(s.ticks.length).toBeLessThanOrEqual(6);
    }
  });
});

describe('ten made-up months, added up a second way', () => {
  const { sessions, body, sleep } = sampleHistory(NOW);
  const all = buildProgressIndex(sessions, { timedNames: ['Plank'] });
  const first = Math.min(...sessions.map((s) => Date.parse(s.startedAt)));
  it.each(RANGES.map((r) => r.id))('%s: the columns, the totals and the parts agree', (id) => {
    const w = windowFor(id, NOW, first);
    const here = sessions.filter((s) => Date.parse(s.startedAt) >= w.start);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    const sets = setsChart(all, w);
    const lifted = here.flatMap((s) => s.sets);
    expect(sets.totalSets).toBe(lifted.length);
    expect(sum(sets.sets)).toBe(lifted.length);
    expect(sum(muscleSets(all, w).map((m) => m.sets))).toBe(lifted.length);
    expect(sets.totalPounds).toBe(Math.round(sum(lifted.map((x) => (x.weightLb ?? 0) * x.reps))));
    const c = workoutsChart(all, SAMPLE_PLAN, w);
    expect([sum(c.workouts), sum(c.extras)]).toEqual([here.filter((s) => s.sets.length).length, here.filter((s) => !s.sets.length).length]);
    const cardio = cardioChart(all, w);
    const entries = here.flatMap((s) => s.cardio ?? []);
    expect(cardio.totalSec).toBe(sum(entries.map((e) => e.durationSec)));
    expect(Math.abs(sum(cardio.minutes) - cardio.totalSec / 60)).toBeLessThanOrEqual(cardio.columns.length / 2);
    expect(sum(cardio.kinds.map((k) => k.times))).toBe(entries.length);
    expect(sum(sleepChart(sleep, w).columns.map((x) => x.nights))).toBe(sleepChart(sleep, w).nights);
  });
  it('puts weight first and keeps blood pressure off the lines', () => {
    expect(bodyMetrics(body, allMetrics(body)).map((m) => m.def.key)).toEqual(['weight', 'bodyFat', 'muscleMass']);
  });
  it('says the same change as the chart it opens', () => {
    const weights = body.entries.filter((e) => e.metric === 'weight');
    expect(changeOver(weights, windowFor('3m', NOW, first), 1)).toBeLessThan(0);
    expect(changeOver(weights.slice(0, 1), windowFor('3m', NOW, first), 1)).toBeNull();
    expect(changeOver([], windowFor('3m', NOW, first), 1)).toBeNull();
  });
});
