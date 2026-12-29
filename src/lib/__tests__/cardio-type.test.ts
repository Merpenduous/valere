import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { type CardioForm, cleanEntry, fromForm, toForm } from '../cardio';
import { PACE, retype, suggestType, titleAfter } from '../cardio-type';
import { buildProgressIndex, listProgressEntries } from '../exercise-progress';
import { type OwnExercise, ownExercisesFor, renameOwn } from '../own-exercises';
import { asButton, pickedQuickButtons, quickButtonsKey, quickLabel, renameQuickButton, saveQuickButtons, START, TRACKS_RUNS, withButton } from '../quick-buttons';
import { pickActivity, quickPicks } from '../quick-log';
import { runEntries } from '../run';
import { saveRun } from '../run-log';
import { dayParts } from '../run-plan';
import { weekCount } from '../you';
import type { CardioEntry, PlanDay, RunDetail, WeeklyPlan, WorkoutSession } from '../types';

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

const NOW = new Date(2026, 11, 30, 19, 0);
const FREE: RunDetail = { kind: 'free', source: 'manual' };
const run = (time: string, distance: string, detail: RunDetail = FREE): CardioForm => ({ machine: 'outdoor', time, values: { distance }, run: detail });
const named = (name: string, time: string, distance: string): CardioForm => ({ machine: 'other', name, time, values: { distance } });
const entry = (f: CardioForm): CardioEntry => {
  const res = fromForm(f);
  if ('error' in res) throw new Error(res.error);
  return res.entry;
};
const session = (id: string, cardio: CardioEntry[], more: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id, userId: 'me', loggedBy: 'me', planDayId: null, title: 'Walk or run outside', startedAt: new Date(2026, 11, 30, 8).toISOString(), finishedAt: new Date(2026, 11, 30, 9).toISOString(), sets: [], cardio, ...more,
});

describe('a second look at the end', () => {
  const to = (f: CardioForm) => suggestType(f)?.to ?? null;

  it('asks about a 26 minute mile logged as a run', () => {
    const ask = suggestType(run('26', '1'))!;
    expect(ask.to).toEqual({ machine: 'other', name: 'Walk' });
    expect(ask).toMatchObject({ title: 'Was this a walk?', why: 'That’s 26:00 a mile, which is walking pace.', no: 'No, keep it as Run' });
  });

  it('says nothing where it could be either, or fits', () => {
    for (const f of [run('30', '3'), run('17:59', '1'), run('13', '1'), named('Walk', '20', '1'), named('Family walk', '12:01', '1'), named('Hike', '45', '1'), named('Bike ride', '30', '5')]) expect(to(f)).toBeNull();
  });

  it('knows each kind from its pace', () => {
    expect(to(run('18:01', '1'))).toEqual({ machine: 'other', name: 'Walk' });
    expect(to(named('Dog walk', '11', '1'))).toEqual({ machine: 'outdoor' });
    expect(to(named('Walk', '20', '6'))).toEqual({ machine: 'other', name: 'Bike ride' });
    expect(to(run('30', '9'))).toEqual({ machine: 'other', name: 'Bike ride' });
    expect(to(named('Bike ride', '40', '2'))).toEqual({ machine: 'other', name: 'Walk' });
    expect(PACE.walkFastest).toBeLessThan(PACE.runSlowest);
  });

  it('gives a planned run with walk breaks more room', () => {
    const plan: RunDetail = { kind: 'run_walk', source: 'timer' };
    expect(to(run('20', '1', plan))).toBeNull();
    expect(to(run('26', '1', plan))).toEqual({ machine: 'other', name: 'Walk' });
  });

  it('keeps a walk on a treadmill on the treadmill, and never doubts a machine', () => {
    expect(to({ ...run('26', '1'), machine: 'treadmill' })).toEqual({ machine: 'treadmill' });
    expect(to({ machine: 'treadmill', time: '26', values: { distance: '1' } })).toBeNull();
    expect(to({ machine: 'bike', time: '40', values: { distance: '1' } })).toBeNull();
    // Plain "Walk or run outside" says both already.
    expect(to({ machine: 'outdoor', time: '26', values: { distance: '1' } })).toBeNull();
  });

  it('says nothing without a distance, or about numbers it can’t believe', () => {
    for (const f of [run('26', ''), run('', '1'), run('1:30', '0.05'), run('30', '0.2'), run('30', '40'), named('Yoga', '30', '1'), named('Run and walk', '26', '1'), named('Indoor cycling', '40', '1'), named('Water walking', '10', '1')]) expect(to(f)).toBeNull();
  });
});

describe('changing what it was', () => {
  const GPS: RunDetail = { kind: 'easy', source: 'gps', effort: 'easy', notes: 'By the river', movingSec: 1500, splits: [{ mi: 1, sec: 1560 }] };
  const long: CardioForm = { ...run('26', '1.02', GPS), values: { distance: '1.02', avgHeartRate: '104', maxHeartRate: '121', calories: '130' } };

  it('keeps the numbers and puts aside what only a run has, and back again', () => {
    const walk = entry(retype(long, { machine: 'other', name: 'Walk' }));
    expect(walk).toEqual({ machine: 'other', name: 'Walk', durationSec: 1560, distance: 1.02, avgHeartRate: 104, maxHeartRate: 121, calories: 130, wasRun: GPS });
    // Through a backup file and opened again later.
    expect(entry(retype(toForm(cleanEntry(walk)), { machine: 'outdoor' }))).toEqual(entry(long));
    expect(entry(retype(run('26', '1'), { machine: 'other', name: 'Walk' })).wasRun).toBeUndefined();
  });

  it('works a distance out again for a rower, and drops a setting the new machine can’t have', () => {
    const bike: CardioForm = { machine: 'bike', time: '30', values: { distance: '5', level: '15', cadenceRpm: '80' } };
    const row = entry(retype(bike, { machine: 'rower' }));
    expect(row).toEqual({ machine: 'rower', durationSec: 1800, distance: 8047 });
    expect(entry(retype(toForm(row), { machine: 'bike' })).distance).toBe(5);
    expect(entry(retype(bike, { machine: 'other', name: 'Bike ride' }))).toEqual({ machine: 'other', name: 'Bike ride', durationSec: 1800, distance: 5 });
  });

  it('keeps a run a run when it was on the treadmill after all, and makes it a walk there the second time', () => {
    const inside = retype(long, { machine: 'treadmill' });
    expect(entry(inside)).toMatchObject({ machine: 'treadmill', run: GPS });
    expect(entry(retype(inside, { machine: 'treadmill' }))).toMatchObject({ machine: 'treadmill', wasRun: GPS });
  });

  it('is followed by its name, the history, Progress and the plan', async () => {
    const day: PlanDay = { id: 'wed', dayOfWeek: 2, title: 'Easy run', exercises: [], cardio: [{ machine: 'outdoor', name: 'Easy run', minutes: 26, inclinePct: null, cue: '', run: { kind: 'easy', week: 2, of: 8, distanceMi: null, blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1500 }] }] } }] };
    const plan: WeeklyPlan = { weekStart: '2026-12-28', startedOn: '2026-12-01', source: 'rules', days: [day], rationale: 'Made up' };
    const was = session('r', [entry(long)], { planDayId: 'wed', title: 'Easy run' });
    expect(dayParts(day, [was], NOW, plan).run).toBe(true);
    const cardio = [entry(retype(long, { machine: 'other', name: 'Walk' }))];
    const now = { ...was, cardio, title: titleAfter(was, cardio) };
    expect(now.title).toBe('Walk');
    expect(dayParts(day, [now], NOW, plan).run).toBe(false);
    expect(weekCount(plan, [now], NOW).done).toBe(0);
    expect(runEntries([now])).toEqual([]);
    expect(listProgressEntries(buildProgressIndex([now])).map((e) => e.id)).toEqual(['cardio:other~walk']);
    // And back: the planned run is ticked again.
    const again = [entry(retype(toForm(cardio[0]), { machine: 'outdoor' }))];
    const back = { ...now, cardio: again, title: titleAfter(now, again) };
    expect(back.title).toBe('Run');
    expect(dayParts(day, [back], NOW, plan).run).toBe(true);

    // The same when it was changed on the way to saving it.
    const saved: WorkoutSession[] = [];
    await saveRun({ userId: 'me', saveSession: async (s) => void saved.push(s), updateSession: async () => {} }, { entry: cardio[0], day, base: null, forUser: 'me', sessionId: 'n', now: NOW });
    expect(saved[0]).toMatchObject({ title: 'Walk', planDayId: 'wed', cardio });
  });

  it('leaves a name the plan gave alone unless it was a run', () => {
    const bike = session('b', [{ machine: 'bike', durationSec: 1800 }], { title: 'Cardio day' });
    expect(titleAfter(bike, [{ machine: 'rower', durationSec: 1800 }])).toBe('Cardio day');
    expect(titleAfter({ ...bike, title: 'Bike' }, [{ machine: 'rower', durationSec: 1800 }])).toBe('Rower');
    expect(titleAfter({ ...bike, title: 'Bike' }, [{ machine: 'bike', durationSec: 60 }])).toBe('Bike');
    expect(titleAfter({ ...bike, title: 'Bike', extra: true }, [{ machine: 'other', name: 'Bike ride', durationSec: 60 }])).toBe('Bike ride');
  });
});

describe('the quick buttons', () => {
  it('starts with the run, and keeps what was picked', () => {
    expect(pickedQuickButtons('me')).toBeNull();
    expect(START).toEqual([{ run: true }]);
    expect(quickLabel(START[0])).toBe(TRACKS_RUNS ? 'Track a run' : 'Run');
    saveQuickButtons('me', withButton(START, 0, { name: 'Family walk' }));
    expect(pickedQuickButtons('me')).toEqual([{ name: 'Family walk' }]);
    expect(pickedQuickButtons('you')).toBeNull();
  });

  it('never has more than two, none, or the same one twice', () => {
    const two = withButton(START, 1, { name: 'Bike' });
    expect(two).toEqual([{ run: true }, { name: 'Bike' }]);
    expect(withButton(two, 2, { name: 'Yoga' })).toEqual(two);
    expect(withButton(two, 0, { name: 'bike' })).toEqual(two);
    expect(withButton(two, 0, { name: 'Yoga' })).toEqual([{ name: 'Yoga' }, { name: 'Bike' }]);
    expect(saveQuickButtons('me', [])).toEqual(START);
    kept.set(quickButtonsKey('me'), '[{"run":true},{"run":true},{"name":" "},{"name":"Swim"},{"name":"Yoga"},7]');
    expect(pickedQuickButtons('me')).toEqual([{ run: true }, { name: 'Swim' }]);
    kept.set(quickButtonsKey('me'), '{nope');
    expect(pickedQuickButtons('me')).toBeNull();
  });

  it('opens the same activity that was picked, for every one that is offered', () => {
    const own: OwnExercise[] = [{ id: 'a', name: 'Pickleball', kind: 'cardio', addedAt: '' }];
    const names = [...quickPicks('cardio', own, [], Infinity), 'Treadmill', 'Bike', 'Elliptical', 'Rower', 'Stair climber'];
    expect(names).toEqual(expect.arrayContaining(['Run', 'Pickleball', 'Yoga']));
    for (const name of names) {
      const picked = pickActivity(name, 'cardio', own, [], NOW);
      if ('error' in picked || picked.kind !== 'cardio') throw new Error(name);
      const again = pickActivity('run' in asButton(picked) ? 'Run' : quickLabel(asButton(picked)), 'cardio', own, [], NOW);
      expect(again).toMatchObject({ machine: picked.machine, ...(picked.name ? { name: picked.name } : {}) });
    }
  });

  it('follows a new name', async () => {
    saveQuickButtons('me', [{ run: true }, { name: 'Family walk' }]);
    const own: OwnExercise = { id: 'f', name: 'Family walk', kind: 'cardio', addedAt: '' };
    const store = { userId: 'me', social: false, listAllSessions: async () => [], updateSession: async () => {}, getPlan: async () => null, savePlan: async () => {} };
    await renameOwn(store as never, ownExercisesFor(store as never), { list: async () => [] } as never, own, 'Dog walk');
    expect(pickedQuickButtons('me')).toEqual([{ run: true }, { name: 'Dog walk' }]);
    renameQuickButton('me', () => false, 'x');
    expect(pickedQuickButtons('me')).toEqual([{ run: true }, { name: 'Dog walk' }]);
  });
});
