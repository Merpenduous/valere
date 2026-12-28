import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { cardioLabel, cleanEntry, formLikeLast, fromForm } from '../cardio';
import { suggestLoad } from '../coach';
import { cleanBackupPlan } from '../data-transfer';
import { findMove, flowFor, flowFromSession, keepMine, mineFor, mineToSave, newLog, saveDayLog, withYourMove } from '../day-log';
import { buildProgressIndex, cardioProgress, listProgressEntries } from '../exercise-progress';
import { startWith } from '../last-time';
import { addToPlan, canTakeOut, changeOnPlan, MAX_MOVES, type OwnExercise, ownExercisesFor, ownMove, parseOwn, pickByName, renamedSession, renameOwn, renameProblem, sameName } from '../own-exercises';
import { goalForm, goalFrom } from '../plan-cardio';
import { newSavedPlan, savedPlansFor } from '../saved-plans';
import type { PlanDay, PlanExercise, WeeklyPlan, WorkoutSession } from '../types';
import { loadDraft } from '../workout-draft';
import { addedNames, addMove, dropMove, goTo, isAdded, loggedSets, planGained, planLost, setWeight, startFlow, toggleSet, toShort } from '../workout-flow';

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

const NOW = new Date(2026, 11, 28, 17, 0);
const ex = (name: string, w: number | null = 20): PlanExercise => ({ name, sets: 3, reps: 10, startWeightLb: w, cue: 'x' });
const DAY: PlanDay = { id: 'day-0', dayOfWeek: 1, title: 'Full body A', exercises: [ex('Goblet squat'), ex('Plank', null)] };
const plan = (...days: PlanDay[]): WeeklyPlan => ({ weekStart: '2026-12-28', source: 'rules', days, rationale: 'Made up' });
const load = (e: { startWeightLb: number | null; reps: number }) => ({ weightLb: e.startWeightLb, reps: e.reps });
const session = (id: string, over: Partial<WorkoutSession>): WorkoutSession => ({
  id, userId: 'me', loggedBy: 'me', planDayId: null, title: 'Full body A', startedAt: '2026-12-20T17:00:00.000Z', finishedAt: '2026-12-20T18:00:00.000Z', sets: [], cardio: [], ...over,
});
const set = (exercise: string, weightLb: number | null, reps: number, setIndex = 0) => ({ exercise, setIndex, weightLb, reps, completedAt: '2026-12-20T17:10:00.000Z' });
const carry: OwnExercise = { id: 'a', name: 'Farmer carry', kind: 'weights', addedAt: '' };
const rope: OwnExercise = { id: 'b', name: 'Jump rope', kind: 'cardio', addedAt: '' };
/** A store with only what these need, kept in memory. */
function fakeStore(p: WeeklyPlan | null, sessions: WorkoutSession[] = []) {
  const s = {
    userId: 'me',
    social: false,
    plan: p,
    sessions,
    getPlan: async () => s.plan,
    savePlan: async (next: WeeklyPlan) => void (s.plan = next),
    listAllSessions: async () => s.sessions,
    updateSession: async (next: WorkoutSession) => void (s.sessions = s.sessions.map((x) => (x.id === next.id ? next : x))),
  };
  return s;
}

describe('the list', () => {
  it('is kept on the phone in demo mode, by name, and wiped with everything else', async () => {
    const mine = ownExercisesFor({ social: false, userId: 'me' });
    await mine.put(rope);
    await mine.put(carry);
    expect((await mine.list()).map((e) => e.name)).toEqual(['Farmer carry', 'Jump rope']);
    await mine.remove('b');
    expect(await mine.list()).toEqual([carry]);
    expect([...kept.keys()]).toEqual(['valere.ownExercises.me']);
  });

  it('leaves out anything that is not an exercise', () => {
    expect(parseOwn({ a: { name: ' Sled ', kind: 'weights' }, b: { name: '', kind: 'cardio' }, c: { name: 'X', kind: 'yoga' }, d: null })).toEqual([{ id: 'a', name: 'Sled', kind: 'weights', addedAt: '' }]);
    expect(parseOwn('no')).toEqual([]);
  });
});

describe('what a typed name means', () => {
  const pick = (name: string, kind: 'weights' | 'cardio' = 'weights', list: OwnExercise[] = [], sessions: WorkoutSession[] = []) => pickByName(name, kind, list, sessions, NOW);

  it('makes a new one with no weight guessed, and saves it', () => {
    expect(pick('  Sled   push ')).toMatchObject({ kind: 'weights', exercise: { name: 'Sled push', sets: 3, reps: 10, startWeightLb: 0, own: true }, own: { name: 'Sled push', kind: 'weights' } });
    expect(pick('Jump rope', 'cardio')).toMatchObject({ kind: 'cardio', machine: 'other', name: 'Jump rope', own: { kind: 'cardio' } });
  });

  it('uses the one that is there, however it is spelled', () => {
    expect(pick('farmer-Carry', 'weights', [carry])).toMatchObject({ exercise: { name: 'Farmer carry' }, own: null });
    expect(pick('goblet squats')).toMatchObject({ exercise: { name: 'Goblet squat', own: true }, own: null });
    expect(pick('Stationary bike', 'cardio')).toEqual({ kind: 'cardio', machine: 'bike', own: null });
  });

  it('goes by a move that was done before, with its sets and reps', () => {
    const done = [session('s', { sets: [set('Sled Push', 90, 12), set('Sled Push', 90, 12, 1)] })];
    expect(pick('sled push', 'weights', [], done)).toMatchObject({ exercise: { name: 'Sled Push', sets: 2, reps: 12, startWeightLb: 0 }, own: { name: 'Sled Push' } });
    const body = [session('s', { sets: [set('Bear crawl', null, 20)] })];
    expect(pick('Bear crawl', 'weights', [], body)).toMatchObject({ exercise: { startWeightLb: null, reps: 20 } });
  });

  it('says so when the name is the other kind, or is no name', () => {
    expect(pick('jump rope', 'weights', [rope])).toEqual({ error: 'You already have Jump rope under Cardio. Pick it there, or use another name.' });
    expect(pick(' !! ')).toEqual({ error: 'Give it a name.' });
  });

  it('never takes two different names for one', () => {
    expect(sameName('Front squat', 'Back squat')).toBe(false);
    expect(sameName('腕立て', '腹筋')).toBe(false);
  });
});

describe('in today’s workout only', () => {
  const start = () => startFlow(DAY, load);

  it('goes at the end with its own place, once', () => {
    const f = addMove(addMove(start(), ownMove('Farmer carry'), load), ownMove('Farmer Carry'), load);
    expect(f.items.map((i) => [i.exercise.name, i.slot])).toEqual([['Goblet squat', 0], ['Plank', 1], ['Farmer carry', 100]]);
    expect(f.planNames).toEqual(['Goblet squat', 'Plank']);
    expect(dropMove(f, 'Farmer carry').items).toHaveLength(2);
    expect(dropMove(f, 'Plank').items).toHaveLength(3);
  });

  it('is still there after the app is closed, and saves like any other move', () => {
    const mine = mineFor(DAY, 'me', [], NOW, load);
    const flow = addMove(mine.flow, ownMove('Farmer carry'), load);
    keepMine(DAY, 'me', mine, toggleSet(setWeight(goTo(flow, 2), 0, 55), 0), NOW, () => 'id');
    const back = mineFor(DAY, 'me', [], NOW, load);
    expect(back.flow.items[2]).toMatchObject({ slot: 100, rows: [{ weightLb: 55, done: true }, {}, {}] });
    const saved = mineToSave(DAY, 'me', back, null, NOW.toISOString())!.session;
    expect(saved).toMatchObject({ planDayId: 'day-0', added: ['Farmer carry'], sets: [{ exercise: 'Farmer carry', weightLb: 55, reps: 10 }] });
    // Last time's numbers fill in the next time it is picked, and it is on Progress.
    expect(startWith([saved], null)(ownMove('Farmer carry'))).toMatchObject({ weightLb: 55, reps: 10 });
    expect(listProgressEntries(buildProgressIndex([saved])).map((l) => l.label)).toContain('Farmer carry');
    // Opened again after it was saved, it is still one for that day only.
    expect(isAdded(flowFromSession(DAY, saved, load).items[2])).toBe(true);
  });

  it('stays in the short version, since it was asked for', () => {
    const many = { ...DAY, exercises: ['A1', 'B1', 'C1', 'D1', 'E1', 'F1'].map((n) => ex(n)) };
    const f = toShort(addMove(startFlow(many, load), ownMove('Farmer carry'), load));
    expect(f.items.map((i) => i.exercise.name)).toContain('Farmer carry');
  });

  it('is offered to the others you log for, without touching what they have done', () => {
    const yours = addMove(start(), ownMove('Farmer carry'), load);
    expect(flowFor(yours, load).items).toHaveLength(3);
    const theirs = toggleSet(start(), 0);
    expect(findMove(theirs, { name: 'Farmer carry', slot: 100 })).toBe(-1);
    const joined = withYourMove(theirs, yours, 'Farmer carry', load);
    expect(joined.items).toHaveLength(3);
    expect(loggedSets(joined)).toHaveLength(1);
    expect(withYourMove(joined, yours, 'Farmer carry', load)).toBe(joined);
  });

  it('asks for a weight instead of making one up', () => {
    const s = suggestLoad([], 'Farmer carry', ownMove('Farmer carry'), null);
    expect(s).toMatchObject({ weightLb: 0, reps: 10 });
    expect(s!.reason).toContain('First time');
  });
});

describe('on the plan', () => {
  it('goes at the end of its workout, and a workout under way keeps its ticks', async () => {
    const other = { ...DAY, id: 'day-1', title: 'Full body B' };
    const store = fakeStore(plan(DAY, other));
    const mine = mineFor(DAY, 'me', [], NOW, load);
    jest.useFakeTimers({ now: NOW });
    keepMine(DAY, 'me', mine, toggleSet(mine.flow, 0), NOW, () => 'id');
    await addToPlan(store, DAY, ownMove('Farmer carry'), []);
    const day = store.plan!.days[0];
    expect(day.exercises.map((e) => e.name)).toEqual(['Goblet squat', 'Plank', 'Farmer carry']);
    expect(store.plan!.days[1]).toEqual(other);
    const under = loadDraft('me', 'me', day)!;
    expect(under.flow.items.map((i) => i.exercise.name)).toEqual(['Goblet squat', 'Plank', 'Farmer carry']);
    expect(loggedSets(under.flow)).toHaveLength(1);
    // Out again, and the ticks are still there.
    await changeOnPlan(store, day, 2, null);
    expect(store.plan!.days[0].exercises).toHaveLength(2);
    expect(loggedSets(loadDraft('me', 'me', store.plan!.days[0])!.flow)).toHaveLength(1);
    jest.useRealTimers();
  });

  it('changes sets and reps, and stays on the plan through a backup', async () => {
    const store = fakeStore(plan({ ...DAY, exercises: [...DAY.exercises, ownMove('Farmer carry')] }));
    await changeOnPlan(store, store.plan!.days[0], 2, { sets: 4, reps: 8 });
    expect(store.plan!.days[0].exercises[2]).toMatchObject({ sets: 4, reps: 8, own: true, startWeightLb: 0 });
    expect(cleanBackupPlan(JSON.parse(JSON.stringify(store.plan)))?.days[0].exercises[2]).toMatchObject({ name: 'Farmer carry', own: true, startWeightLb: 0 });
  });

  it('says no to a second one, a full workout, a changed plan, and taking out the only move', async () => {
    const store = fakeStore(plan(DAY));
    await expect(addToPlan(store, DAY, ownMove('goblet squats'), [])).rejects.toThrow('already in this workout');
    const full = { ...DAY, exercises: Array.from({ length: MAX_MOVES }, (_, i) => ex(`Move ${i}x`)) };
    await expect(addToPlan(fakeStore(plan(full)), full, ownMove('Farmer carry'), [])).rejects.toThrow('all the exercises');
    await expect(addToPlan(fakeStore(plan({ ...DAY, title: 'Other' })), DAY, ownMove('Farmer carry'), [])).rejects.toThrow('changed');
    const one = { ...DAY, exercises: [ownMove('Farmer carry')] };
    expect(canTakeOut(one)).toBe(false);
    await expect(changeOnPlan(fakeStore(plan(one)), one, 0, null)).rejects.toThrow('only thing');
  });

  it('keeps ticked sets of a move that leaves the plan', () => {
    const f = planLost(toggleSet(goTo(startFlow(DAY, load), 0), 0), 0);
    expect(f.planNames).toEqual(['Plank']);
    expect(f.items.map((i) => [i.exercise.name, i.slot, i.rows.length])).toEqual([['Goblet squat', 100, 1], ['Plank', 0, 3]]);
    expect(addedNames(f)).toEqual(['Goblet squat']);
  });

  it('takes the plan’s place when it was in today already', () => {
    const f = planGained(addMove(startFlow(DAY, load), ownMove('Farmer carry'), load), ownMove('Farmer carry'), load);
    expect(f.items.map((i) => i.slot)).toEqual([0, 1, 2]);
  });
});

describe('cardio of your own', () => {
  it('keeps its name through the form, last time’s numbers and the plan', () => {
    const res = fromForm({ ...formLikeLast({ machine: 'other', name: 'Jump rope' }, []), time: '12' });
    expect(res).toMatchObject({ entry: { machine: 'other', name: 'Jump rope', durationSec: 720 } });
    const entry = (res as { entry: Parameters<typeof cleanEntry>[0] }).entry;
    expect(cardioLabel(cleanEntry(entry)!)).toBe('Jump rope');
    const done = [session('s', { cardio: [entry, { machine: 'other', name: 'Swimming', durationSec: 1800 }] })];
    expect(formLikeLast({ machine: 'other', name: 'Jump rope' }, done).time).toBe('12');
    expect(cardioProgress(buildProgressIndex(done), 'cardio:all', NOW)!.machines.map((m) => m.key).sort()).toEqual(['other~jump rope', 'other~swimming']);
    const goal = goalFrom({ machine: 'other', time: '15', distance: '', incline: '', first: false }, null, 'Jump rope');
    expect(goal).toMatchObject({ item: { name: 'Jump rope', machine: 'other', own: true, minutes: 15 } });
    expect(goalForm((goal as { item: Parameters<typeof goalForm>[0] }).item).time).toBe('15');
  });
});

describe('another name', () => {
  const history = [session('s1', { sets: [set('Farmer carry', 50, 10), set('Goblet squat', 20, 10)], added: ['Farmer carry'] }), session('s2', { title: 'Jump rope', cardio: [{ machine: 'other', name: 'Jump rope', durationSec: 600 }] })];

  it('goes everywhere the old one was, and the numbers stay', async () => {
    const p = plan({ ...DAY, exercises: [...DAY.exercises, ownMove('Farmer carry')] });
    const store = fakeStore(p, history);
    const mine = ownExercisesFor(store as never);
    const saved = savedPlansFor(store as never);
    await mine.put(carry);
    await saved.add(newSavedPlan(p, 'Winter', undefined, NOW));
    saveDayLog('me', { ...newLog(DAY, 'mia', 'Mia', new Date(), () => 'x'), flow: addMove(startFlow(DAY, load), ownMove('Farmer carry'), load) });
    await renameOwn(store as never, mine, saved, carry, ' Suitcase carry ');
    expect(store.sessions[0]).toMatchObject({ added: ['Suitcase carry'], sets: [{ exercise: 'Suitcase carry', weightLb: 50 }, { exercise: 'Goblet squat' }] });
    expect(store.sessions[1]).toEqual(history[1]);
    expect(store.plan!.days[0].exercises[2].name).toBe('Suitcase carry');
    expect((await saved.list())[0]).toMatchObject({ name: 'Winter' });
    expect((await saved.list())[0].plan.days[0].exercises[2].name).toBe('Suitcase carry');
    expect(kept.get('valere.dayLog.me.mia.day-0')).toContain('Suitcase carry');
    expect(await mine.list()).toEqual([{ ...carry, name: 'Suitcase carry' }]);
  });

  it('renames cardio, and a workout named after it', () => {
    expect(renamedSession(history[1], rope, 'Skipping')).toMatchObject({ title: 'Skipping', cardio: [{ name: 'Skipping', durationSec: 600 }] });
    expect(renamedSession(history[0], rope, 'Skipping')).toBeNull();
  });

  it('can be tried again after the connection drops, because the list is last', async () => {
    const store = fakeStore(null, history);
    const mine = ownExercisesFor(store as never);
    await mine.put(carry);
    const broken = { ...store, updateSession: async () => Promise.reject(new Error('offline')) };
    await expect(renameOwn(broken as never, mine, savedPlansFor(store as never), carry, 'Suitcase carry')).rejects.toThrow('offline');
    expect(await mine.list()).toEqual([carry]);
  });

  it('never takes over the history of another exercise', () => {
    const list = [carry, rope];
    expect(renameProblem('Goblet squats', carry, list, [])).toContain('already');
    expect(renameProblem('Jump rope', carry, list, [])).toContain('already');
    expect(renameProblem('Sled push', carry, list, [session('s', { sets: [set('Sled push', 90, 5)] })])).toContain('already');
    expect(renameProblem('Bike', rope, list, [])).toContain('already');
    expect(renameProblem('Farmer Carry', carry, list, history)).toBeNull();
    expect(renameProblem('Suitcase carry', carry, list, history)).toBeNull();
    expect(renameProblem('  ', carry, list, [])).toBe('Give it a name.');
  });
});
