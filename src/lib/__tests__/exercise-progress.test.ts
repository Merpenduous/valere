import { describe, expect, it, jest } from '@jest/globals';

import { evenLabels, fitLabels, labelWidth, valueOrder } from '../chart-labels';
import {
  agoLabel,
  ALL_CARDIO_ID,
  buildProgressIndex,
  cardioProgress,
  changeLabel,
  CHART_WEEKS,
  exerciseKey,
  liftProgress,
  listProgressEntries,
  resolveSelection,
  RUNNING_ID,
  runningProgress,
  searchEntries,
  weekWindow,
} from '../exercise-progress';
import { mondayOf } from '../plan';
import { loadProgressPick, progressPickKey, saveProgressPick } from '../progress-pick';
import type { CardioEntry, WorkoutSession } from '../types';

// The phone's storage, kept in memory for the test (as in run-draft.test.ts).
jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
const memoryStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, String(v)),
  removeItem: (k: string) => void kept.delete(k),
  clear: () => kept.clear(),
};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage });

const now = new Date(2026, 11, 4, 12); // Friday 4 December 2026
/** `days` before `now`, at 7 in the morning local time. */
const ago = (days: number, hour = 7) => new Date(2026, 11, 4 - days, hour).toISOString();

let n = 0;
type SetSpec = [exercise: string, weightLb: number | null, reps: number];
function session(at: string, sets: SetSpec[], cardio?: CardioEntry[], finished = true): WorkoutSession {
  return {
    id: `s${n++}`,
    userId: 'u',
    loggedBy: 'u',
    planDayId: null,
    title: 'Workout',
    startedAt: at,
    finishedAt: finished ? at : null,
    sets: sets.map(([exercise, weightLb, reps], i) => ({ exercise, setIndex: i, weightLb, reps })),
    ...(cardio ? { cardio } : {}),
  };
}
const run = (min: number, mi: number | null, kind: 'easy' | 'long' = 'easy'): CardioEntry => ({
  machine: 'outdoor',
  durationSec: min * 60,
  ...(mi === null ? {} : { distance: mi }),
  run: { kind, source: 'manual' },
});
const entriesOf = (sessions: WorkoutSession[], timedNames?: string[]) => listProgressEntries(buildProgressIndex(sessions, { timedNames }));
const lift = (sessions: WorkoutSession[], name: string, timedNames?: string[]) => liftProgress(buildProgressIndex(sessions, { timedNames }), `lift:${exerciseKey(name)}`, now);

describe('exerciseKey', () => {
  it('folds spellings of the same name together', () => {
    const key = exerciseKey('Dumbbell bench press');
    for (const name of ['DB bench press', 'dumbbell Bench Presses', ' Dumbbell  bench-press ', 'DB Bench Press']) expect(exerciseKey(name)).toBe(key);
    expect(exerciseKey('Push-ups')).toBe(exerciseKey('push ups'));
    expect(exerciseKey('Pushup')).toBe(exerciseKey('Push-Ups'));
    expect(exerciseKey('KB swings')).toBe(exerciseKey('Kettlebell swing'));
    expect(exerciseKey('Lat pull-down')).toBe(exerciseKey('Lat pulldowns'));
  });

  it('never merges names with a different word in them', () => {
    const keys = ['Dumbbell bench press', 'Incline dumbbell bench press', 'Barbell bench press', 'Bench press', 'Dumbbell press', 'Close-grip bench press', 'Single-leg Romanian deadlift', 'Romanian deadlift'].map(exerciseKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(exerciseKey('Front squat')).not.toBe(exerciseKey('Squat'));
    expect(exerciseKey('Side plank')).not.toBe(exerciseKey('Plank'));
    expect(exerciseKey('  ')).toBe('');
  });
});

describe('the picker list', () => {
  it('lists each exercise once under its latest spelling, most recently done first', () => {
    const sessions = [
      session(ago(20), [['DB bench press', 20, 10], ['Goblet squat', 30, 10]]),
      session(ago(6), [['Dumbbell bench press', 25, 10], ['Plank', null, 40]]),
      session(ago(2), [['Goblet squat', 35, 8], ['Push-ups', null, 12]]),
    ];
    const entries = entriesOf(sessions);
    expect(entries.map((e) => e.label)).toEqual(['Goblet squat', 'Push-ups', 'Dumbbell bench press', 'Plank']);
    expect(entries.map((e) => e.kind)).toEqual(['weight', 'reps', 'weight', 'time']);
    expect(entries.map((e) => e.sessions)).toEqual([2, 1, 2, 1]);
    expect(entries[0].detail).toBe('Best 35 lb × 8');
    expect(entries[1].detail).toBe('Best 12 reps');
    expect(entries[3].detail).toBe('Best 40 sec');
    expect(entries.every((e) => e.id.startsWith('lift:'))).toBe(true);
  });

  it('does not care what order the history arrives in, and leaves out unfinished workouts and blank names', () => {
    const a = session(ago(9), [['Squat', 100, 5]]);
    const b = session(ago(3), [['Deadlift', 150, 5]]);
    const open = session(ago(1), [['Curl', 20, 10]], undefined, false);
    const blank = session(ago(1), [['  ', 20, 10]]);
    expect(entriesOf([b, open, a, blank]).map((e) => e.label)).toEqual(['Deadlift', 'Squat']);
    expect(entriesOf([a, blank, b, open]).map((e) => e.label)).toEqual(['Deadlift', 'Squat']);
    expect(entriesOf([])).toEqual([]);
    expect(entriesOf([{ ...a, startedAt: 'not a date' }])).toEqual([]);
  });

  it('gives running, each cardio machine and all cardio entries of their own', () => {
    const sessions = [
      session(ago(12), [['Squat', 100, 5]], [{ machine: 'bike', durationSec: 1200, distance: 5 }]),
      session(ago(5), [], [run(25, 2.5)]),
      session(ago(4), [], [{ machine: 'rower', durationSec: 600, distance: 2000 }]),
      session(ago(1), [], [{ machine: 'bike', durationSec: 1800, distance: 8 }]),
    ];
    const entries = entriesOf(sessions);
    expect(entries.map((e) => e.id)).toEqual(['cardio:bike', ALL_CARDIO_ID, 'cardio:rower', RUNNING_ID, 'lift:squat']);
    expect(entries.map((e) => e.label)).toEqual(['Bike', 'All cardio', 'Rower', 'Running', 'Squat']);
    expect(entries[0]).toMatchObject({ kind: 'cardio', sessions: 2, detail: 'Longest 30 min · farthest 8 mi' });
    expect(entries[2].detail).toBe('Longest 10 min · farthest 2000 m');
    expect(entries[3]).toMatchObject({ kind: 'running', sessions: 1, detail: '1 run · 2.5 mi' });
  });

  it('keeps a run out of its machine, and has no "All cardio" when there is only one kind', () => {
    const onlyRuns = [session(ago(3), [], [run(20, 2)]), session(ago(1), [], [{ ...run(30, null), machine: 'treadmill' }])];
    expect(entriesOf(onlyRuns).map((e) => e.id)).toEqual([RUNNING_ID]);
    const walkAndRun = [session(ago(3), [], [run(20, 2)]), session(ago(1), [], [{ machine: 'outdoor', durationSec: 2400, distance: 2 }])];
    expect(entriesOf(walkAndRun).map((e) => e.id)).toEqual(['cardio:outdoor', ALL_CARDIO_ID, RUNNING_ID]);
    expect(entriesOf([session(ago(1), [], [{ machine: 'bike', durationSec: 600 }])]).map((e) => e.id)).toEqual(['cardio:bike']);
  });

  it('searches by words in any spelling, and falls back to the most recent when the remembered pick is gone', () => {
    const entries = entriesOf([session(ago(2), [['Dumbbell bench press', 20, 10], ['Lat pulldown', 50, 10], ['Push-ups', null, 10]])]);
    expect(searchEntries(entries, 'db bench').map((e) => e.label)).toEqual(['Dumbbell bench press']);
    expect(searchEntries(entries, 'PULL').map((e) => e.label)).toEqual(['Lat pulldown']);
    expect(searchEntries(entries, 'push up').map((e) => e.label)).toEqual(['Push-ups']);
    expect(searchEntries(entries, 'zzz')).toEqual([]);
    expect(searchEntries(entries, '  ')).toBe(entries);
    expect(resolveSelection(entries, 'lift:lat pulldown')).toBe('lift:lat pulldown');
    expect(resolveSelection(entries, 'lift:gone')).toBe('lift:dumbbell bench press');
    expect(resolveSelection(entries, null)).toBe('lift:dumbbell bench press');
    expect(resolveSelection([], 'running')).toBeNull();
  });
});

describe('a weighted lift', () => {
  // One workout a week for ten weeks, 20 lb going up 5 lb a week, with a week missed.
  const weekly = [63, 56, 49, 42, 35, 21, 14, 7, 0].map((d, i) => session(ago(d), [['Goblet squat', 20 + i * 5, 10], ['Goblet squat', 20 + i * 5, 8]]));

  it('charts the top weight of each week, with the missed week left as a gap', () => {
    const p = lift(weekly, 'goblet squats');
    expect(p).not.toBeNull();
    if (!p) return;
    expect(p).toMatchObject({ kind: 'weight', unit: 'lb', label: 'Goblet squat', sessions: 9, measure: 'Top weight each week' });
    expect(p.points.map((x) => x.value)).toEqual([20, 25, 30, 35, 40, 45, 50, 55, 60]);
    expect(p.weeks).toHaveLength(10);
    expect(p.weeks.map((w) => w.value)).toEqual([20, 25, 30, 35, 40, null, 45, 50, 55, 60]);
    expect(p.weeks[9].weekStart).toBe(mondayOf(now));
    expect(p.latest).toMatchObject({ value: 60, reps: 10 });
    expect(p.best).toMatchObject({ value: 60, reps: 10 });
    expect(p.latestIsBest).toBe(true);
  });

  it('gives the change over 4 and 8 weeks against the last workout that far back', () => {
    const p = lift(weekly, 'Goblet squat');
    expect(p?.change4).toBe(20); // 60 now, 40 five weeks ago (nothing four weeks ago)
    expect(p?.change8).toBe(35); // 25 eight weeks ago
    expect(p?.sinceFirst).toBe(40);
    expect(p?.summary).toContain('+40 lb since your first');
    expect(p?.summary).toContain('That is your best so far.');
  });

  it('says nothing about 4 or 8 weeks when there is nothing that far back, or nothing since', () => {
    const fresh = lift([session(ago(10), [['Squat', 100, 5]]), session(ago(3), [['Squat', 105, 5]])], 'Squat');
    expect(fresh).toMatchObject({ change4: null, change8: null, sinceFirst: 5 });
    const stale = lift([session(ago(200), [['Squat', 100, 5]]), session(ago(150), [['Squat', 110, 5]])], 'Squat');
    expect(stale).toMatchObject({ change4: null, change8: null, sinceFirst: 10 });
    // An old favourite still shows its history: the chart ends at its last week, not at an empty today.
    expect(stale?.weeks[stale.weeks.length - 1].value).toBe(110);
    const down = lift([session(ago(40), [['Squat', 100, 5]]), session(ago(1), [['Squat', 90, 5]])], 'Squat');
    expect(down).toMatchObject({ change4: -10, change8: null, latestIsBest: false });
    expect(down?.summary).toContain('−10 lb since');
    expect(down?.summary).toContain('Your best is 100 lb for 5');
  });

  it('takes the heaviest set, then the most reps at that weight, and keeps a record with the day it was first set', () => {
    const p = lift(
      [session(ago(14), [['Row', 50, 12], ['Row', 60, 6], ['Row', 60, 8], ['Row', 40, 20]]), session(ago(7), [['Row', 60, 8]]), session(ago(1), [['Row', 55, 15]])],
      'Row',
    );
    expect(p?.points.map((x) => [x.value, x.reps])).toEqual([[60, 8], [60, 8], [55, 15]]);
    expect(p?.best.at).toBe(ago(14));
    expect(p?.latestIsBest).toBe(false);
  });

  it('merges spellings into one history and keeps a different movement apart', () => {
    const sessions = [
      session(ago(21), [['DB bench press', 20, 10]]),
      session(ago(14), [['Dumbbell Bench Presses', 25, 10]]),
      session(ago(7), [['Incline dumbbell bench press', 15, 10]]),
      session(ago(1), [['Dumbbell bench press', 30, 10]]),
    ];
    expect(lift(sessions, 'db bench press')).toMatchObject({ label: 'Dumbbell bench press', sessions: 3 });
    expect(lift(sessions, 'db bench press')?.points.map((x) => x.value)).toEqual([20, 25, 30]);
    expect(lift(sessions, 'Incline DB bench press')).toMatchObject({ sessions: 1, sinceFirst: null });
    expect(entriesOf(sessions)).toHaveLength(2);
  });

  it('keeps half-pound steps exact (the app only stores pounds)', () => {
    const p = lift([session(ago(8), [['Press', 17.5, 8]]), session(ago(1), [['Press', 22.5, 8]])], 'Press');
    expect(p?.sinceFirst).toBe(5);
    expect(p?.weeks.map((w) => w.value)).toEqual([17.5, 22.5]);
  });
});

describe('bodyweight moves and timed holds', () => {
  it('charts the most reps in a set for a bodyweight move', () => {
    const p = lift([session(ago(15), [['Push-ups', null, 8], ['Push-ups', null, 6]]), session(ago(8), [['Push ups', null, 10]]), session(ago(1), [['Pushups', 0, 13]])], 'push-ups');
    expect(p).toMatchObject({ kind: 'reps', unit: 'reps', sessions: 3, sinceFirst: 5, measure: 'Most reps in a set each week' });
    expect(p?.points.map((x) => x.value)).toEqual([8, 10, 13]);
    expect(p?.summary).toContain('13 reps');
  });

  it('charts the longest hold for a timed move: known holds, and anything the plan marks as timed', () => {
    const sessions = [session(ago(8), [['Plank', null, 30], ['Copenhagen hold', null, 20], ['Plank shoulder taps', null, 16]]), session(ago(1), [['Plank', null, 45], ['Copenhagen hold', null, 25]])];
    expect(lift(sessions, 'Plank')).toMatchObject({ kind: 'time', unit: 'sec', sinceFirst: 15, measure: 'Longest hold each week' });
    // Not a known hold and not marked by the plan: counted in reps, never guessed from a word in the name.
    expect(lift(sessions, 'Plank shoulder taps')).toMatchObject({ kind: 'reps' });
    expect(lift(sessions, 'Copenhagen hold')).toMatchObject({ kind: 'reps' });
    expect(lift(sessions, 'Copenhagen hold', ['Copenhagen Holds'])).toMatchObject({ kind: 'time', unit: 'sec' });
  });

  it('goes by weight only when at least half the workouts had one', () => {
    const mostlyWeighted = [session(ago(15), [['Pull-up', null, 6]]), session(ago(8), [['Pull-up', 10, 5]]), session(ago(1), [['Pull-up', 15, 5]]), session(ago(0), [['Pull-up', 20, 4]])];
    const p = lift(mostlyWeighted, 'Pull-up');
    expect(p).toMatchObject({ kind: 'weight', sessions: 4 });
    expect(p?.points.map((x) => x.value)).toEqual([10, 15, 20]);
    const mostlyBodyweight = [session(ago(15), [['Pull-up', null, 6]]), session(ago(8), [['Pull-up', null, 7]]), session(ago(1), [['Pull-up', 10, 5]])];
    expect(lift(mostlyBodyweight, 'Pull-up')).toMatchObject({ kind: 'reps', sessions: 3 });
    expect(lift(mostlyBodyweight, 'Pull-up')?.points.map((x) => x.value)).toEqual([6, 7, 5]);
  });
});

describe('one workout only', () => {
  it('gives the number and no trend', () => {
    const p = lift([session(ago(2), [['Goblet squat', 20, 10]])], 'Goblet squat');
    expect(p).toMatchObject({ sessions: 1, sinceFirst: null, change4: null, change8: null, latestIsBest: false });
    expect(p?.weeks).toHaveLength(1);
    expect(p?.summary).toContain('one workout so far, 20 lb for 10');
    expect(p?.summary).toContain('Log it again');
  });

  it('is null for an exercise that is not in the history, or an id of another kind', () => {
    const index = buildProgressIndex([session(ago(2), [['Goblet squat', 20, 10]])]);
    expect(liftProgress(index, 'lift:deadlift', now)).toBeNull();
    expect(liftProgress(index, RUNNING_ID, now)).toBeNull();
    expect(cardioProgress(index, 'cardio:bike', now)).toBeNull();
    expect(cardioProgress(index, ALL_CARDIO_ID, now)).toBeNull();
    expect(cardioProgress(index, 'lift:goblet squat', now)).toBeNull();
    expect(runningProgress(index, now)).toBeNull();
  });
});

describe('cardio', () => {
  const sessions = [
    session(ago(28), [], [{ machine: 'bike', durationSec: 1200, distance: 5 }]),
    session(ago(14), [['Squat', 100, 5]], [{ machine: 'bike', durationSec: 1500, distance: 6.5, level: 6 }]),
    session(ago(13), [], [{ machine: 'treadmill', durationSec: 1800, distance: 1.5, inclinePct: 6 }]),
    session(ago(3), [], [run(30, 3)]),
    session(ago(1), [], [{ machine: 'bike', durationSec: 2400, distance: 10 }, { machine: 'rower', durationSec: 600, distance: 2000 }]),
  ];
  const index = buildProgressIndex(sessions);

  it('shows one machine: minutes each week with the empty weeks, longest, farthest and the latest entry', () => {
    const p = cardioProgress(index, 'cardio:bike', now);
    expect(p).toMatchObject({ label: 'Bike', machine: 'bike', sessions: 3, longestSec: 2400, farthest: '10 mi', latestPaceSecPerMi: null, machines: [] });
    expect(p?.weeks.map((w) => w.value)).toEqual([20, null, 25, null, 40]);
    expect(p?.thisWeek).toEqual({ minutes: 40, miles: 10, sessions: 1 });
    expect(p?.latestLine).toBe('40 min · 10 mi');
    expect(p?.summary).toBe('Bike: 40 minutes this week. 3 of the last 5 weeks have a session, 40 minutes in the biggest.');
  });

  it('gives a pace for a treadmill or outdoor walk with a distance, and keeps runs out of the machine', () => {
    const p = cardioProgress(index, 'cardio:treadmill', now);
    expect(p).toMatchObject({ sessions: 1, latestPaceSecPerMi: 1200, farthest: '1.5 mi' });
    expect(p?.summary).toContain('one session so far, 30 min');
    expect(cardioProgress(index, 'cardio:outdoor', now)).toBeNull();
    expect(cardioProgress(index, 'cardio:rower', now)).toMatchObject({ farthest: '2000 m', longestSec: 600 });
  });

  it('adds everything up for all cardio, runs included', () => {
    const p = cardioProgress(index, ALL_CARDIO_ID, now);
    expect(p).toMatchObject({ label: 'All cardio', machine: null, sessions: 5, longestSec: null, farthest: null });
    expect(p?.weeks.map((w) => w.value)).toEqual([20, null, 55, null, 80]);
    expect(p?.machines.map((m) => m.label)).toEqual(['Bike', 'Rower', 'Walk or run outside', 'Treadmill']);
    expect(p?.latestLine).toBe('Bike · 40 min · 10 mi');
  });
});

describe('running', () => {
  it('reuses the running page’s weeks, bests and pace', () => {
    const sessions = [
      session(ago(30), [], [run(20, 2)]),
      session(ago(23), [], [run(22, 2.2)]),
      session(ago(16), [], [run(24, 2.5)]),
      session(ago(9), [], [run(26, 2.8)]),
      session(ago(2), [], [run(30, 3.3, 'long')]),
      session(ago(1), [], [{ ...run(15, null), machine: 'treadmill' }]),
    ];
    const p = runningProgress(buildProgressIndex(sessions), now);
    expect(p).not.toBeNull();
    if (!p) return;
    expect(p.weeks).toHaveLength(8);
    expect(p.metric).toBe('distance');
    expect(p.thisWeek).toMatchObject({ runs: 2, miles: 3.3, withDistance: 1 });
    expect(p.totals).toMatchObject({ runs: 6, miles: 12.8 });
    expect(p.bests.longestDistance?.miles).toBe(3.3);
    expect(p.latestPaceSecPerMi).toBeCloseTo((30 * 60) / 3.3);
    expect(p.paceLine).toBe('Your easy runs are getting quicker.');
    expect(p.summary).toBe('Running: 3.3 miles this week. You ran in 5 of the last 8 weeks. Your easy runs are getting quicker.');
  });

  it('is honest about one run, and about runs with no distance', () => {
    const one = runningProgress(buildProgressIndex([session(ago(2), [], [run(20, null)])]), now);
    expect(one).toMatchObject({ metric: 'time', latestPaceSecPerMi: null, paceLine: null });
    expect(one?.summary).toContain('one run so far, 20 min');
    const idle = runningProgress(buildProgressIndex([session(ago(20), [], [run(20, 2)]), session(ago(13), [], [run(20, 2)])]), now);
    expect(idle?.summary).toContain('no runs yet this week');
  });
});

describe('weeks and wording', () => {
  it('covers every week from the first to this one, and never more than the limit', () => {
    expect(weekWindow('2026-11-16', '2026-11-30', now)).toEqual(['2026-11-16', '2026-11-23', '2026-11-30']);
    expect(weekWindow('2026-11-30', '2026-11-30', now)).toEqual(['2026-11-30']);
    // Last done two weeks ago: the chart still runs up to this week.
    expect(weekWindow('2026-11-02', '2026-11-16', now)).toEqual(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    const long = weekWindow('2025-01-06', '2026-11-30', now);
    expect(long).toHaveLength(CHART_WEEKS);
    expect(long[long.length - 1]).toBe('2026-11-30');
    expect(long[0]).toBe('2026-09-14');
    // Not done for longer than the chart is wide: it ends at the last week it was done.
    const old = weekWindow('2026-01-05', '2026-03-02', now);
    expect(old[old.length - 1]).toBe('2026-03-02');
    expect(old).toHaveLength(9);
  });

  it('steps week by week across a clock change', () => {
    const weeks = weekWindow('2026-10-19', '2026-11-09', new Date(2026, 10, 11));
    expect(weeks).toEqual(['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09']);
    const spring = weekWindow('2026-03-02', '2026-03-23', new Date(2026, 2, 25));
    expect(spring).toEqual(['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23']);
  });

  it('says how long ago in plain words', () => {
    expect(agoLabel(ago(0), now)).toBe('today');
    expect(agoLabel(ago(1, 23), now)).toBe('yesterday');
    expect(agoLabel(ago(5), now)).toBe('5 days ago');
    expect(agoLabel(ago(21), now)).toBe('3 weeks ago');
    expect(agoLabel(ago(200), now)).not.toContain('ago');
    expect(agoLabel('nonsense', now)).toBe('');
    expect(changeLabel(10, 'lb')).toBe('+10 lb');
    expect(changeLabel(-2.5, 'lb')).toBe('−2.5 lb');
    expect(changeLabel(0, 'sec')).toBe('no change');
  });
});

describe('a long history', () => {
  it('reads five years of workouts quickly, and each exercise after that costs next to nothing', () => {
    const names = Array.from({ length: 40 }, (_, i) => `Exercise ${i}`);
    const sessions: WorkoutSession[] = [];
    for (let d = 0; d < 1800; d++) {
      const sets: SetSpec[] = [];
      for (let e = 0; e < 6; e++) for (let k = 0; k < 4; k++) sets.push([names[(d + e * 7) % names.length], e % 3 === 0 ? null : 50 + (d % 90), 8 + k]);
      sessions.push(session(ago(1800 - d), sets, d % 3 === 0 ? [d % 6 === 0 ? run(30, 3) : { machine: 'bike', durationSec: 1800, distance: 8 }] : undefined));
    }
    const t0 = Date.now();
    const index = buildProgressIndex(sessions);
    const entries = listProgressEntries(index);
    const built = Date.now() - t0;
    expect(entries).toHaveLength(40 + 3);
    const t1 = Date.now();
    for (const e of entries) {
      const p = liftProgress(index, e.id, now);
      if (p) expect(p.weeks.length).toBeLessThanOrEqual(CHART_WEEKS);
    }
    cardioProgress(index, ALL_CARDIO_ID, now);
    runningProgress(index, now);
    const each = Date.now() - t1;
    // 43,200 sets. Generous limits, so a slow CI machine does not fail this; a quadratic walk would take far longer.
    expect(built).toBeLessThan(2000);
    expect(each).toBeLessThan(2000);
  });
});

describe('remembering the pick', () => {
  it('saves and loads per person under a "valere." key, and ignores anything that is not an id', () => {
    expect(progressPickKey('me').startsWith('valere.')).toBe(true);
    expect(progressPickKey('me')).not.toBe(progressPickKey('you'));
    localStorage.clear();
    expect(loadProgressPick('me')).toBeNull();
    saveProgressPick('me', 'lift:goblet squat');
    saveProgressPick('you', RUNNING_ID);
    expect(loadProgressPick('me')).toBe('lift:goblet squat');
    expect(loadProgressPick('you')).toBe(RUNNING_ID);
    saveProgressPick('me', 'cardio:bike');
    expect(loadProgressPick('me')).toBe('cardio:bike');
    localStorage.setItem(progressPickKey('me'), '{"oops":1}');
    expect(loadProgressPick('me')).toBeNull();
    localStorage.setItem(progressPickKey('me'), `lift:${'x'.repeat(300)}`);
    expect(loadProgressPick('me')).toBeNull();
  });

  it('never throws when storage is unavailable', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    try {
      expect(loadProgressPick('me')).toBeNull();
      expect(() => saveProgressPick('me', RUNNING_ID)).not.toThrow();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage });
    }
  });
});

describe('chart labels', () => {
  const slots = (count: number, total: number, gap: number, text: string, fontSize: number) => {
    const col = (total - gap * (count - 1)) / count;
    return Array.from({ length: count }, (_, i) => ({ center: i * (col + gap) + col / 2, width: labelWidth(text, fontSize) }));
  };
  const clear = (placed: { left: number; width: number }[], total: number) => {
    expect(placed[0].left).toBeGreaterThanOrEqual(0);
    expect(placed[placed.length - 1].left + placed[placed.length - 1].width).toBeLessThanOrEqual(total);
    for (let i = 1; i < placed.length; i++) expect(placed[i].left - (placed[i - 1].left + placed[i - 1].width)).toBeGreaterThanOrEqual(4);
  };

  it('keeps every label when they fit', () => {
    const placed = evenLabels(slots(6, 316, 12, '11/23', 13), 316);
    expect(placed.map((p) => p.index)).toEqual([0, 1, 2, 3, 4, 5]);
    clear(placed, 316);
  });

  it('thins the labels evenly, always keeping the latest, when 8 to 12 weeks share a phone-width card', () => {
    // 316 is the width inside a card on a 390 pt phone.
    for (const count of [8, 9, 10, 11, 12]) {
      const placed = evenLabels(slots(count, 316, count > 10 ? 3 : 4, '12/28', 11), 316);
      expect(placed[placed.length - 1].index).toBe(count - 1);
      expect(placed.length).toBeGreaterThanOrEqual(4);
      clear(placed, 316);
    }
    const twelve = evenLabels(slots(12, 316, 3, '12/28', 11), 316).map((p) => p.index);
    expect(twelve).toEqual([1, 3, 5, 7, 9, 11]);
    // Labels of different widths ("10/5" next to "10/12") still come out evenly spaced.
    const col = (316 - 28) / 8;
    const mixed = ['10/12', '10/19', '10/26', '11/2', '11/9', '11/16', '11/23', '11/30'].map((t, i) => ({ center: i * (col + 4) + col / 2, width: labelWidth(t, 11) }));
    const gaps = evenLabels(mixed, 316).map((p) => p.index);
    expect(new Set(gaps.slice(1).map((x, i) => x - gaps[i])).size).toBe(1);
    expect(evenLabels([{ center: 10, width: 500 }], 316)).toEqual([]);
  });

  it('keeps the latest and the highest number first, and never places a label wider than the chart', () => {
    const values = [100, 105, 110, 142.5, 115, 120, 125, 130, 135, 137.5, 140, 140];
    expect(valueOrder(values).slice(0, 3)).toEqual([11, 3, 0]);
    const all = slots(12, 316, 3, '142.5', 11);
    const placed = fitLabels(all, 316, valueOrder(values));
    expect(placed.map((p) => p.index)).toContain(11);
    expect(placed.map((p) => p.index)).toContain(3);
    clear(placed, 316);
    expect(fitLabels([{ center: 10, width: 500 }], 316, [0])).toEqual([]);
    expect(fitLabels([], 316, [])).toEqual([]);
    expect(valueOrder([])).toEqual([]);
  });
});
