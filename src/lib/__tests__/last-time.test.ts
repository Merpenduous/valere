import { describe, expect, it, jest } from '@jest/globals';

import type { DayLog } from '../day-log';
import { savedFor } from '../day-log';
import { startingLoad, startWith } from '../last-time';
import type { LoggedSet, PlanExercise, WorkoutSession } from '../types';
import { differs, newRows, setLoad, startFlow, toggleSet, withLoad, withWeight } from '../workout-flow';

jest.mock('../local-storage', () => ({}));

const squat: PlanExercise = { name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' };
const set = (weightLb: number | null, reps: number, setIndex: number, exercise = 'Goblet squat'): LoggedSet => ({ exercise, setIndex, weightLb, reps, effort: null });
const workout = (day: string, sets: LoggedSet[], finished = true): WorkoutSession => ({
  id: day,
  userId: 'alex',
  loggedBy: 'alex',
  planDayId: null,
  title: 'Full body A',
  startedAt: `${day}T15:00:00Z`,
  finishedAt: finished ? `${day}T15:40:00Z` : null,
  sets,
});
const rowsFor = (history: WorkoutSession[], ex = squat) => newRows(Math.max(1, ex.sets), startingLoad(history, ex, null, new Date('2026-12-07T15:00:00Z'))).map((r) => [r.weightLb, r.reps]);

describe('filling sets in from last time', () => {
  it('uses the latest finished workout, set by set, not a step up', () => {
    const history = [
      workout('2026-12-01', [set(20, 10, 0), set(20, 10, 1), set(20, 10, 2)]),
      workout('2026-12-04', [set(30, 7, 2), set(25, 10, 0), set(30, 9, 1)]),
      workout('2026-12-05', [set(99, 1, 0)], false),
    ];
    expect(rowsFor(history)).toEqual([[25, 10], [30, 9], [30, 7]]);
    // Every rep hit and long due for more: still last time's number.
    expect(rowsFor([workout('2026-11-30', [set(20, 10, 0), set(20, 10, 1), set(20, 10, 2)])])).toEqual([[20, 10], [20, 10], [20, 10]]);
  });
  it('repeats the last set when there were fewer, and leaves off extra ones', () => {
    expect(rowsFor([workout('2026-12-04', [set(25, 12, 0)])])).toEqual([[25, 12], [25, 12], [25, 12]]);
    expect(rowsFor([workout('2026-12-04', [1, 2, 3, 4, 5].map((n, i) => set(n * 5, 10, i)))])).toEqual([[5, 10], [10, 10], [15, 10]]);
  });
  it('matches the name whatever its capitals', () => {
    expect(rowsFor([workout('2026-12-04', [set(35, 8, 0, 'goblet Squat')])])[0]).toEqual([35, 8]);
  });
  it('starts a first time at Val’s weight', () => {
    expect(rowsFor([])).toEqual([[20, 10], [20, 10], [20, 10]]);
  });
  it('keeps a weight box on a move that has a weight, and none on one that doesn’t', () => {
    expect(rowsFor([workout('2026-12-04', [set(null, 10, 0)])])[0]).toEqual([0, 10]);
    expect(rowsFor([workout('2026-12-04', [set(null, 40, 0, 'Plank')])], { ...squat, name: 'Plank', startWeightLb: null, timed: true })[0]).toEqual([null, 40]);
  });
});

describe('Val’s idea beside them', () => {
  it('goes on the sets still to do, and is then no different', () => {
    const history = [workout('2026-12-04', [set(25, 10, 0), set(25, 10, 1), set(25, 8, 2)])];
    const flow = toggleSet(startFlow({ exercises: [squat] }, startWith(history, null)), 0);
    const idea = { weightLb: 27.5, reps: 10 };
    expect(differs(flow.items[0].rows, idea)).toBe(true);
    const used = setLoad(flow, idea);
    expect(used.items[0].rows.map((r) => [r.weightLb, r.reps, r.done])).toEqual([[25, 10, true], [27.5, 10, false], [27.5, 10, false]]);
    expect(differs(used.items[0].rows, idea)).toBe(false);
  });
  it('keeps the weight box when the idea is bodyweight', () => {
    expect(withLoad([{ weightLb: 5, reps: 8, done: false }], { weightLb: null, reps: 10 })[0]).toEqual({ weightLb: 0, reps: 10, done: false });
    expect(differs([{ weightLb: 0, reps: 10, done: false }], { weightLb: null, reps: 10 })).toBe(false);
  });
});

describe('changing one weight', () => {
  const rows = (...w: number[]) => w.map((weightLb) => ({ weightLb, done: false }));
  it('carries on to the sets after it that were the same', () => {
    expect(withWeight(rows(25, 25, 25), 0, 30).map((r) => r.weightLb)).toEqual([30, 30, 30]);
    expect(withWeight(rows(25, 25, 25), 1, 30).map((r) => r.weightLb)).toEqual([25, 30, 30]);
  });
  it('leaves a set alone that was heavier last time, and the ones after it', () => {
    // Typing 30 goes through 3 on the way. The last set was 30 already and must not be pulled along.
    expect(withWeight(withWeight(rows(25, 35, 30), 0, 3), 0, 30).map((r) => r.weightLb)).toEqual([30, 35, 30]);
  });
  it('steps over a set that is ticked', () => {
    const mixed = [{ weightLb: 25, done: false }, { weightLb: 20, done: true }, { weightLb: 25, done: false }];
    expect(withWeight(mixed, 0, 30).map((r) => r.weightLb)).toEqual([30, 20, 30]);
  });
});

describe('someone who doesn’t share their workouts', () => {
  const log = (extra: Partial<DayLog>): DayLog => ({
    v: 1, date: '2026-12-04', dayId: 'day-0', title: 'Full body A', userId: 'sam', name: 'Sam', sessionId: 's1', startedAt: '2026-12-04T15:00:00Z', cardio: {}, unsaved: false, savedAt: '2026-12-04T15:40:00Z',
    flow: { planNames: ['Goblet squat'], index: 0, short: false, items: [{ exercise: squat, slot: 0, effort: 'right', rows: [{ weightLb: 15, reps: 10, done: true }, { weightLb: 15, reps: 9, done: false }] }] },
    ...extra,
  });
  it('starts from what was logged for them on this phone', () => {
    const past = savedFor([log({}), log({ userId: 'kit', sessionId: 's2' }), log({ unsaved: true, sessionId: 's3' })], 'sam', 'alex');
    expect(past.map((s) => s.id)).toEqual(['s1']);
    expect(rowsFor(past)).toEqual([[15, 10], [15, 10], [15, 10]]);
  });
});
