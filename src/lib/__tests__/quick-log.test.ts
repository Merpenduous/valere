import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { fromForm } from '../cardio';
import { lastTwoFeltBad } from '../coach';
import { buildBackup, parseImport } from '../data-transfer';
import { buildProgressIndex, cardioProgress, listProgressEntries, liftProgress, runningProgress } from '../exercise-progress';
import { pickWin, workoutNumber } from '../finish';
import { loadNote, makeNote, noteSaved, saveNote } from '../gym-plan-note';
import { missedDay } from '../missed';
import { type OwnExercise, type Picked, renamedSession } from '../own-exercises';
import { computeStats } from '../progress';
import {
  activityForm, dayName, daysBackOf, entryFor, extrasOn, extrasThisWeek, extraSummary, movedTo, namesList, pickActivity, quickPicks, quickProgressId, quickSession, savedOn, setsFrom, startSets, whenDone,
} from '../quick-log';
import { todayView } from '../today';
import type { CardioEntry, PlanDay, WeeklyPlan, WorkoutSession } from '../types';
import { weekCount, weekCountLabel } from '../you';

jest.mock('../local-storage', () => ({}));
jest.mock('../firebase', () => ({ firebase: null, backendConfigured: false }));

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  };
});

// Wednesday evening. The plan has Monday, Wednesday and Friday.
const NOW = new Date(2026, 11, 30, 19, 0);
const day = (id: string, dayOfWeek: number): PlanDay => ({ id, dayOfWeek, title: `Workout ${id}`, exercises: [{ name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' }] });
const PLAN: WeeklyPlan = { weekStart: '2026-12-28', startedOn: '2026-12-01', source: 'rules', days: [day('mon', 0), day('wed', 2), day('fri', 4)], rationale: 'Made up' };
const WALK: CardioEntry = { machine: 'other', name: 'Family walk', durationSec: 45 * 60, distance: 2 };
const id = (n: string) => ({ id: n, userId: 'me', loggedBy: 'me' });
const walk = (back = 0, sessions: WorkoutSession[] = [], n = 'w') => quickSession({ cardio: WALK }, id(n), whenDone(NOW, back, WALK.durationSec, sessions));
const pushUps = (back = 0, n = 'p') => quickSession({ name: 'Push-ups', sets: [{ exercise: 'Push-ups', setIndex: 0, weightLb: null, reps: 15 }] }, id(n), whenDone(NOW, back, 0, []));
const workout = (dayId: string | null, back: number, over: Partial<WorkoutSession> = {}): WorkoutSession => {
  const at = new Date(2026, 11, 30 - back, 8).toISOString();
  return { id: `${dayId}-${back}`, userId: 'me', loggedBy: 'me', planDayId: dayId, title: 'Workout', startedAt: at, finishedAt: at, sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10 }], ...over };
};
const cardio = (p: Picked | { error: string }) => {
  if ('error' in p || p.kind !== 'cardio') throw new Error('not cardio');
  return p;
};

describe('picking what it was', () => {
  it('offers a family walk to someone who has logged nothing', () => {
    expect(quickPicks('cardio', [], [])).toEqual(expect.arrayContaining(['Walk', 'Family walk', 'Run']));
    expect(quickPicks('weights', [], []).length).toBeGreaterThan(0);
  });

  it('puts what was done last first, each name once', () => {
    const own: OwnExercise[] = [{ id: 'a', name: 'Pickleball', kind: 'cardio', addedAt: '' }, { id: 'b', name: 'Farmer carry', kind: 'weights', addedAt: '' }];
    const list = quickPicks('cardio', own, [walk()]);
    expect(list.slice(0, 2)).toEqual(['Family walk', 'Pickleball']);
    expect(list.filter((n) => n === 'Family walk')).toHaveLength(1);
    expect(quickPicks('weights', own, [workout('mon', 2), pushUps()]).slice(0, 3)).toEqual(['Push-ups', 'Farmer carry', 'Goblet squat']);
  });

  it('keeps a new name for next time, and uses the one that is there for another spelling', () => {
    expect(pickActivity('Family walk', 'cardio', [], [], NOW)).toMatchObject({ machine: 'other', name: 'Family walk', own: { name: 'Family walk', kind: 'cardio' } });
    const own: OwnExercise[] = [{ id: 'a', name: 'Family walk', kind: 'cardio', addedAt: '' }];
    expect(pickActivity('family  WALKS', 'cardio', own, [], NOW)).toEqual({ kind: 'cardio', machine: 'other', name: 'Family walk', own: null });
    expect(pickActivity('Family walk', 'weights', own, [], NOW)).toHaveProperty('error');
    expect(pickActivity('Treadmill', 'cardio', own, [], NOW)).toMatchObject({ machine: 'treadmill' });
  });

  it('logs a plain run as a run, under Running', () => {
    const form = activityForm(cardio(pickActivity('run', 'cardio', [], [], NOW)), []);
    const res = fromForm({ ...form, time: '30', values: { distance: '3' } });
    if ('error' in res) throw new Error(res.error);
    const s = quickSession({ cardio: res.entry }, id('r'), whenDone(NOW, 0, 1800, []));
    expect(s.title).toBe('Run');
    expect(runningProgress(buildProgressIndex([s]), NOW)?.totals.runs).toBe(1);
    // One they had already named "Run" stays what it was.
    expect(pickActivity('Run', 'cardio', [{ id: 'a', name: 'Run', kind: 'cardio', addedAt: '' }], [], NOW)).toMatchObject({ machine: 'other', name: 'Run' });
  });
});

describe('what is filled in', () => {
  it('starts a walk at last time’s time and distance, and an old heart rate never comes back', () => {
    const before = quickSession({ cardio: { ...WALK, avgHeartRate: 110 } }, id('w'), whenDone(NOW, 3, 60, []));
    const form = activityForm(cardio(pickActivity('Family walk', 'cardio', [], [before], NOW)), [before]);
    expect(form).toMatchObject({ name: 'Family walk', time: '45', values: { distance: '2' } });
    expect(form.values.avgHeartRate).toBeUndefined();
  });

  it('starts sets at last time’s, or empty', () => {
    expect(startSets([], 'Push-ups')).toEqual([{ weight: '', reps: '' }]);
    expect(startSets([pushUps()], 'push-ups')).toEqual([{ weight: '', reps: '15' }]);
  });

  it('checks the sets', () => {
    expect(setsFrom([{ weight: '', reps: '12' }, { weight: '', reps: '' }, { weight: '20', reps: '8' }], 'Row')).toEqual({
      sets: [
        { exercise: 'Row', setIndex: 0, weightLb: null, reps: 12, effort: null },
        { exercise: 'Row', setIndex: 1, weightLb: 20, reps: 8, effort: null },
      ],
    });
    expect(setsFrom([{ weight: '', reps: '' }], 'Row')).toHaveProperty('error');
    expect(setsFrom([{ weight: '20', reps: '' }], 'Row')).toHaveProperty('error');
    expect(setsFrom([{ weight: '1.2.3', reps: '5' }], 'Row')).toHaveProperty('error');
    expect(setsFrom([{ weight: '', reps: '600' }], 'Row')).toHaveProperty('error');
    expect(setsFrom([{ weight: '', reps: '600' }], 'Plank', true)).toHaveProperty('sets');
  });
});

describe('which day', () => {
  it('puts today’s so that it ends now, and never on the day before', () => {
    expect(whenDone(NOW, 0, 2700, []).finishedAt).toBe(NOW.toISOString());
    const justAfter = new Date(2026, 11, 30, 0, 10);
    const w = whenDone(justAfter, 0, 2700, []);
    expect(new Date(w.startedAt).getDate()).toBe(30);
  });

  it('puts an earlier day’s at noon there, and two never share a time', () => {
    const one = walk(3);
    const two = walk(3, [one], 'w2');
    expect(new Date(one.startedAt)).toEqual(new Date(2026, 11, 27, 12, 0));
    expect(new Date(two.startedAt)).toEqual(new Date(2026, 11, 27, 12, 1));
    expect(daysBackOf(two, NOW)).toBe(3);
  });

  it('crosses a clock change without slipping a day', () => {
    const after = new Date(2027, 2, 15, 8, 0);
    for (let back = 0; back < 5; back++) expect(new Date(whenDone(after, back, 600, []).startedAt).getDate()).toBe(15 - back);
  });

  it('moves to another day, and leaves the time alone when the day is the same', () => {
    const s = walk(1);
    expect(movedTo(s, NOW, 1, [s])).toBe(s);
    const m = movedTo(s, NOW, 4, [s]);
    expect(daysBackOf(m, NOW)).toBe(4);
    expect(Date.parse(m.finishedAt!) - Date.parse(m.startedAt)).toBe(2700_000);
    expect(m).toMatchObject({ id: s.id, extra: true, cardio: [WALK] });
  });

  it('says the day plainly', () => {
    expect([dayName(NOW, 0), dayName(NOW, 1)]).toEqual(['Today', 'Yesterday']);
    expect(savedOn(NOW, 3)).toBe('on Sunday');
    expect(savedOn(NOW, 10)).toBe('on December 20');
  });
});

describe('who came', () => {
  it('gives everyone the walk, and heart rate to nobody it wasn’t read from', () => {
    const e = { cardio: { ...WALK, avgHeartRate: 110, calories: 200 } };
    expect(entryFor(e, 'me', ['me', 'mia'], 'me')).toEqual(e);
    expect(entryFor(e, 'mia', ['me', 'mia'], 'me')).toEqual({ cardio: WALK });
    expect(entryFor(e, 'mia', ['mia'], 'me')).toEqual(e);
    expect(namesList(['your', 'Mia’s', 'Ben’s'])).toBe('your, Mia’s and Ben’s');
  });
});

describe('what it counts toward', () => {
  it('is on Progress and in the totals, and never one of the plan’s workouts', () => {
    const all = [workout('mon', 2), walk(), pushUps(1)];
    expect(weekCount(PLAN, all, NOW)).toEqual({ done: 1, planned: 3 });
    expect(extrasThisWeek(PLAN, all, NOW)).toBe(2);
    expect(weekCountLabel(weekCount(PLAN, all, NOW), 2)).toEqual({ value: '1 of 3', label: 'this week, plus 2 extra' });
    expect(weekCountLabel({ done: 0, planned: 0 }, 1)).toEqual({ value: '1', label: 'this week' });
    expect(computeStats(all, NOW).workouts).toBe(3);
    const index = buildProgressIndex(all);
    const entries = listProgressEntries(index).map((e) => e.id);
    for (const e of [{ cardio: WALK }, { name: 'Push-ups', sets: [] }]) expect(entries).toContain(quickProgressId(e));
    expect(cardioProgress(index, quickProgressId({ cardio: WALK }), NOW)).toMatchObject({ sessions: 1, thisWeek: { minutes: 45 } });
    expect(liftProgress(index, quickProgressId({ name: 'Push-ups', sets: [] }), NOW)?.latest.value).toBe(15);
  });

  it('keeps a week with only a walk in it from being an empty one', () => {
    expect(computeStats([walk()], NOW).recent).toMatchObject({ trained: 1, thisWeek: true });
  });

  it('leaves today’s workout and a missed one where they are', () => {
    const all = [workout('fri', 5), walk(), pushUps(), pushUps(2, 'p2')];
    const v = todayView({ plan: PLAN, sessions: all, now: NOW });
    expect(v.pages[0].day?.id).toBe('wed');
    expect(v.did).toBeNull();
    expect(missedDay({ plan: PLAN, sessions: all, now: NOW })?.id).toBe('mon');
    // The same sets from a workout with a partner do cover it.
    expect(missedDay({ plan: PLAN, sessions: [workout('fri', 5), workout(null, 2)], now: NOW })).toBeNull();
  });

  it('works with no plan at all and before a first workout', () => {
    expect(todayView({ plan: PLAN, sessions: [walk()], now: NOW }).firstDay).toBe(true);
    const first = workout('mon', 0);
    expect(workoutNumber(first, [walk(1), first])).toBe(1);
    expect(pickWin(first, [walk(1), first], PLAN, NOW).kind).toBe('first');
    expect(extrasThisWeek(null, [walk()], NOW)).toBe(1);
  });

  it('doesn’t quiet the gym reminder', () => {
    expect(makeNote(PLAN, [], [pushUps()], NOW).trained).toBeNull();
    saveNote('me', makeNote(PLAN, [], [], NOW));
    noteSaved('me', pushUps());
    expect(loadNote('me')?.trained).toBeNull();
  });

  it('says nothing about how the lifts have felt', () => {
    expect(lastTwoFeltBad([workout('mon', 2, { feel: 'bad' }), workout('fri', 5, { feel: 'bad' }), pushUps()])).toBe(true);
  });

  it('counts a runner’s run with the plan’s runs, not twice', () => {
    const runs: WeeklyPlan = { ...PLAN, days: [{ ...day('wed', 2), cardio: [{ machine: 'outdoor', name: 'Easy run', minutes: 30, inclinePct: null, cue: '', run: { kind: 'easy', blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1800 }] }], week: 1, of: 8 } }] }] };
    const ran = quickSession({ cardio: { machine: 'outdoor', durationSec: 1800, run: { kind: 'free', source: 'manual' } } }, id('r'), whenDone(NOW, 0, 1800, []));
    expect(extrasThisWeek(runs, [ran, walk()], NOW)).toBe(1);
    expect(extrasThisWeek(PLAN, [ran, walk()], NOW)).toBe(2);
  });
});

describe('afterwards', () => {
  it('lists the day’s, in order, with what was done', () => {
    const list = extrasOn([pushUps(), walk(), walk(1, [], 'y'), workout('wed', 0)], NOW);
    expect(list.map((s) => `${s.title}: ${extraSummary(s)}`)).toEqual(['Family walk: 45 min · 2 mi', 'Push-ups: 1 set']);
  });

  it('takes a new name everywhere, title and all', () => {
    expect(renamedSession(walk(), { name: 'Family walk', kind: 'cardio' }, 'Dog walk')).toMatchObject({ title: 'Dog walk', cardio: [{ name: 'Dog walk' }] });
    expect(renamedSession(pushUps(), { name: 'Push-ups', kind: 'weights' }, 'Knee push-ups')).toMatchObject({ title: 'Knee push-ups', sets: [{ exercise: 'Knee push-ups' }] });
  });

  it('comes back from a backup still marked', () => {
    const text = JSON.stringify(buildBackup({ profile: null, plan: PLAN, sessions: [walk(), workout('mon', 2)] }, NOW));
    const back = parseImport(text, { userId: 'me', unit: 'lb', now: NOW }).sessions;
    expect(back.find((s) => s.id === 'w')).toMatchObject({ extra: true, title: 'Family walk' });
    expect(back.find((s) => s.id === 'mon-2')).not.toHaveProperty('extra');
  });
});
