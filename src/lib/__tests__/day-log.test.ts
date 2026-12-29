import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  allDayLogs,
  cardioEntriesOf,
  cardioLogged,
  type DayLog,
  dayLogsFor,
  findMove,
  flowFor,
  flowFromSession,
  howMuch,
  keepMine,
  mineFor,
  mineToSave,
  mineUnsaved,
  saveDayLog,
  theirsToSave,
} from '../day-log';
import { loadExtraDays, setExtraDay } from '../extra-day';
import { saveLeftovers } from '../leftovers';
import type { Store } from '../store';
import { loadPeople, shortNames } from '../today-data';
import type { Group, PlanDay, WorkoutSession } from '../types';
import { loadDraft, saveDraft } from '../workout-draft';
import { goTo, loggedSets, swapMove, toggleSet, type WorkoutFlow } from '../workout-flow';

jest.mock('../local-storage', () => ({}));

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

const ex = (name: string, sets = 3, w: number | null = 20) => ({ name, sets, reps: 10, startWeightLb: w, cue: '' });
const DAY: PlanDay = { id: 'day-0', dayOfWeek: 0, title: 'Full body A', exercises: [ex('Goblet squat'), ex('Plank', 2, null)], cardio: [{ machine: 'bike', name: 'Easy bike', minutes: 12, cue: '' }] };
const load = (e: { startWeightLb: number | null; reps: number }) => ({ weightLb: e.startWeightLb, reps: e.reps });
const NOW = new Date(2026, 11, 28, 17, 0);
const at = (min: number) => new Date(NOW.getTime() + min * 60000);
const id = () => 'new-id';
const tick = (f: WorkoutFlow, item: number, row = 0) => toggleSet(goTo(f, item), row);
const saved = (extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: 's1', userId: 'me', loggedBy: 'me', planDayId: 'day-0', title: 'Full body A', startedAt: at(-60).toISOString(), finishedAt: at(-30).toISOString(),
  sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 25, reps: 9, effort: 'right' }], cardio: [], ...extra,
});
const log = (extra: Partial<DayLog> = {}): DayLog => ({
  v: 1, date: '2026-12-28', dayId: 'day-0', title: 'Full body A', userId: 'mia', name: 'Mia', sessionId: 'mia-1', startedAt: NOW.toISOString(), flow: null, cardio: {}, unsaved: true, savedAt: NOW.toISOString(), ...extra,
});

describe('your own sets from Today', () => {
  it('are the same workout the one-at-a-time screen picks up', () => {
    const fresh = mineFor(DAY, 'me', [], NOW, load);
    expect(fresh.started).toBe(false);
    const mine = keepMine(DAY, 'me', fresh, tick(fresh.flow, 1), NOW, id);
    const draft = loadDraft('me', 'me', DAY, at(5).getTime());
    expect(draft).toMatchObject({ sessionId: 'new-id', startedAt: NOW.toISOString() });
    expect(loggedSets(draft!.flow)).toEqual([{ exercise: 'Plank', setIndex: 0, weightLb: null, reps: 10, effort: null }]);
    expect(mineUnsaved(mine)).toBe(true);
    // Later ones keep the id and the start, and the clock runs from the first tick.
    const later = keepMine(DAY, 'me', mine, tick(mine.flow, 0), at(20), () => 'other');
    expect(later).toMatchObject({ sessionId: 'new-id', startedAt: NOW.toISOString(), elapsedSeconds: 1200 });
    expect(keepMine(DAY, 'me', later, later.flow, at(500), id).elapsedSeconds).toBe(1200);
  });

  it('carry on from one left on the workout screen', () => {
    const flow = tick(mineFor(DAY, 'me', [], NOW, load).flow, 0);
    saveDraft('me', 'me', { v: 2, planDayId: 'day-0', sessionId: 'd1', startedAt: at(-10).toISOString(), elapsedSeconds: 600, flow, savedAt: NOW.toISOString() });
    expect(mineFor(DAY, 'me', [], at(1), load)).toMatchObject({ sessionId: 'd1', started: true, base: null });
  });

  it('save as one workout with the planned cardio, and not at all when nothing was done', () => {
    const fresh = mineFor(DAY, 'me', [], NOW, load);
    expect(mineToSave(DAY, 'me', fresh, null, 'end')).toBeNull();
    const mine = keepMine(DAY, 'me', fresh, tick(fresh.flow, 0), NOW, id);
    const save = mineToSave(DAY, 'me', mine, log({ userId: 'me', cardio: { 0: { machine: 'bike', time: '12', values: {} } } }), 'end')!;
    expect(save.change).toBe(false);
    expect(save.session).toMatchObject({ id: 'new-id', userId: 'me', loggedBy: 'me', planDayId: 'day-0', title: 'Full body A', finishedAt: 'end', cardio: [{ machine: 'bike', durationSec: 720 }] });
    expect(save.session.sets).toHaveLength(1);
    // Cardio alone is a workout too, under its own id.
    expect(mineToSave(DAY, 'me', fresh, log({ userId: 'me', sessionId: 'c1', cardio: { 0: { machine: 'bike', time: '12', values: {} } } }), 'end')!.session).toMatchObject({ id: 'c1', sets: [] });
  });
});

describe('adding to a workout saved earlier today', () => {
  it('ticks what was done and leaves the rest open', () => {
    const flow = flowFromSession(DAY, saved(), load);
    expect(flow.items[0].rows).toEqual([{ weightLb: 25, reps: 9, done: true }, { weightLb: 20, reps: 10, done: false }, { weightLb: 20, reps: 10, done: false }]);
    expect(flow.items[0].effort).toBe('right');
    expect(flow.items[1].rows.some((r) => r.done)).toBe(false);
  });

  it('keeps a move that was swapped in, and more sets than planned', () => {
    const sets = [0, 1, 2, 3].map((setIndex) => ({ exercise: 'Goblet squat', setIndex, weightLb: 25, reps: 9 }));
    const flow = flowFromSession(DAY, saved({ sets: [...sets, { exercise: 'Leg press', setIndex: 0, weightLb: 90, reps: 10 }] }), load);
    expect(flow.items[0].rows).toHaveLength(4);
    expect(flow.items[2]).toMatchObject({ exercise: { name: 'Leg press' }, rows: [{ weightLb: 90, reps: 10, done: true }] });
    expect(loggedSets(flow)).toHaveLength(5);
  });

  it('changes that workout and never makes a second one', () => {
    const base = saved({ feel: 'good', cardio: [{ machine: 'bike', durationSec: 600 }] });
    const mine = mineFor(DAY, 'me', [base], NOW, load);
    expect(mineUnsaved(mine)).toBe(false);
    const more = keepMine(DAY, 'me', mine, tick(mine.flow, 1), NOW, id);
    expect(mineUnsaved(more)).toBe(true);
    // Read back from the phone, it still knows which workout it belongs to.
    const again = mineFor(DAY, 'me', [base], at(1), load);
    const save = mineToSave(DAY, 'me', again, null, 'end')!;
    expect(save).toMatchObject({ change: true, session: { id: 's1', feel: 'good', startedAt: base.startedAt, cardio: base.cardio } });
    expect(save.session.sets).toHaveLength(2);
  });

  it('keeps who logged it', () => {
    const base = saved({ loggedBy: 'mia' });
    const mine = mineFor(DAY, 'me', [base], NOW, load);
    expect(mineToSave(DAY, 'me', keepMine(DAY, 'me', mine, tick(mine.flow, 1), NOW, id), null, 'end')!.session.loggedBy).toBe('mia');
  });

  it('leaves yesterday’s workout alone', () => {
    const old = saved({ startedAt: at(-24 * 60).toISOString() });
    expect(mineFor(DAY, 'me', [old], NOW, load)).toMatchObject({ base: null, sessionId: null });
  });
});

describe('someone else’s sets', () => {
  it('start from your moves, swaps included, at their own weights, with nothing ticked', () => {
    const mine = tick(mineFor(DAY, 'me', [], NOW, load).flow, 0);
    const swapped = swapMove(goTo(mine, 0), ex('Leg press', 3, 90), load);
    const theirs = flowFor(swapped, () => ({ weightLb: 5, reps: 8 }));
    expect(theirs.items.map((i) => i.exercise.name)).toEqual(['Goblet squat', 'Leg press', 'Plank']);
    expect(theirs.items.every((i) => i.rows.length === i.exercise.sets && i.rows.every((r) => !r.done && r.weightLb === 5 && r.reps === 8))).toBe(true);
  });

  it('are found by the move’s name, or by its place when they do another one', () => {
    const flow = flowFor(mineFor(DAY, 'me', [], NOW, load).flow, load);
    expect(findMove(flow, { name: 'plank', slot: 0 })).toBe(1);
    expect(findMove(flow, { name: 'Leg press', slot: 1 })).toBe(1);
    expect(findMove(flow, { name: 'Leg press', slot: 7 })).toBe(0);
  });

  it('save to them, say who logged it, and don’t claim a day of their own plan', () => {
    const flow = tick(flowFor(mineFor(DAY, 'me', [], NOW, load).flow, load), 0);
    expect(theirsToSave(log({ flow }), 'me', 'end')!.session).toEqual({
      id: 'mia-1', userId: 'mia', loggedBy: 'me', planDayId: null, title: 'Full body A', startedAt: NOW.toISOString(), finishedAt: 'end',
      sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10, effort: null }], cardio: [],
    });
    expect(theirsToSave(log({ flow: flowFor(flow, load) }), 'me', 'end')).toBeNull();
  });

  it('are kept apart by person, by workout and by whose phone it is', () => {
    const flow = flowFor(mineFor(DAY, 'me', [], NOW, load).flow, load);
    saveDayLog('me', log({ flow }));
    saveDayLog('me', log({ flow, userId: 'sam', name: 'Sam' }));
    saveDayLog('me', log({ flow, dayId: 'day-2' }));
    saveDayLog('mia', log({ flow, userId: 'me', name: 'Alex' }));
    kept.set('valere.dayLog.me.bad.day-0', '{"v":1}');
    kept.set('valere.dayLog.me.worse.day-0', 'x');
    expect(allDayLogs('me')).toHaveLength(3);
    expect(dayLogsFor(allDayLogs('me'), 'day-0', '2026-12-28', NOW.getTime()).map((l) => l.userId)).toEqual(['mia', 'sam']);
    // Saved ones are gone the next day. One still being done past midnight is not.
    expect(dayLogsFor([log({ unsaved: false })], 'day-0', '2026-12-29', at(60).getTime())).toHaveLength(0);
    expect(dayLogsFor([log()], 'day-0', '2026-12-29', at(60).getTime())).toHaveLength(1);
    expect(dayLogsFor([log()], 'day-0', '2026-12-29', at(12 * 60).getTime())).toHaveLength(0);
  });
});

describe('planned cardio', () => {
  it('is read from the phone, or from the saved workout by machine', () => {
    const l = log({ cardio: { 0: { machine: 'treadmill', time: '20', values: {} } } });
    expect(cardioLogged(DAY, 0, l, null)).toMatchObject({ machine: 'treadmill', durationSec: 1200 });
    expect(cardioLogged(DAY, 0, null, saved({ cardio: [{ machine: 'bike', durationSec: 600 }] }))).toMatchObject({ durationSec: 600 });
    expect(cardioLogged(DAY, 0, null, saved())).toBeNull();
    expect(cardioEntriesOf(log({ cardio: { 0: { machine: 'bike', time: '', values: {} } } }))).toEqual([]);
  });

  it('is said in a few words', () => {
    expect([howMuch(1, 0), howMuch(3, 1), howMuch(0, 1)]).toEqual(['1 set', '3 sets and cardio', 'cardio']);
  });
});

describe('sets ticked and never finished', () => {
  const store = (fail: string[] = []) => {
    const done: WorkoutSession[] = [];
    const save = async (s: WorkoutSession) => {
      if (fail.includes(s.userId)) throw new Error('no signal');
      done.push(s);
    };
    return { done, store: { userId: 'me', saveSession: save, updateSession: save } as unknown as Store };
  };
  const both = () => {
    const fresh = mineFor(DAY, 'me', [], NOW, load);
    keepMine(DAY, 'me', fresh, tick(fresh.flow, 0), NOW, id);
    saveDayLog('me', log({ userId: 'me', name: 'You', cardio: { 0: { machine: 'bike', time: '12', values: {} } } }));
    saveDayLog('me', log({ flow: tick(flowFor(fresh.flow, load), 0) }));
  };
  const next = at(14 * 60).getTime();

  it('are saved the next day, on the day they were done, once', async () => {
    both();
    const s = store();
    const lines = await saveLeftovers(s.store, { days: [DAY] }, [], '2026-12-29', next);
    expect(lines).toEqual(['Monday: 1 set and cardio for you', 'Monday: 1 set for Mia']);
    expect(s.done).toHaveLength(2);
    expect(s.done[0]).toMatchObject({ id: 'new-id', userId: 'me', planDayId: 'day-0', title: 'Full body A', finishedAt: NOW.toISOString() });
    expect(s.done[1]).toMatchObject({ id: 'mia-1', userId: 'mia', loggedBy: 'me', planDayId: null });
    expect(await saveLeftovers(s.store, { days: [DAY] }, [], '2026-12-29', next)).toEqual([]);
  });

  it('wait on the phone when saving fails, one person at a time', async () => {
    both();
    const s = store(['mia']);
    expect(await saveLeftovers(s.store, { days: [DAY] }, [], '2026-12-29', next)).toHaveLength(1);
    const again = store();
    expect(await saveLeftovers(again.store, { days: [DAY] }, [], '2026-12-29', next)).toEqual(['Monday: 1 set for Mia']);
  });

  it('are left alone the same day, just after midnight, and when there is nothing ticked', async () => {
    both();
    const s = store();
    expect(await saveLeftovers(s.store, { days: [DAY] }, [], '2026-12-28', at(300).getTime())).toEqual([]);
    expect(await saveLeftovers(s.store, { days: [DAY] }, [], '2026-12-29', at(120).getTime())).toEqual([]);
    expect(s.done).toEqual([]);
  });

  it('never bring back a workout paused on the workout screen, which is dropped as before', async () => {
    const flow = tick(mineFor(DAY, 'me', [], NOW, load).flow, 0);
    saveDraft('me', 'me', { v: 2, planDayId: 'day-0', sessionId: 'd1', startedAt: NOW.toISOString(), elapsedSeconds: 0, flow, savedAt: NOW.toISOString() });
    expect(await saveLeftovers(store().store, { days: [DAY] }, [], '2026-12-29', next)).toEqual([]);
    // One begun on Today is still saved after carrying on there.
    const mine = keepMine(DAY, 'me', mineFor(DAY, 'me', [], NOW, load), flow, NOW, id);
    saveDraft('me', 'me', { v: 2, planDayId: 'day-0', sessionId: mine.sessionId!, startedAt: NOW.toISOString(), elapsedSeconds: 9, flow, savedAt: NOW.toISOString() });
    expect(await saveLeftovers(store().store, { days: [DAY] }, [], '2026-12-29', next)).toHaveLength(1);
  });
});

describe('workouts put on a day', () => {
  it('are kept per person, one a day, and forgotten once the day is past', () => {
    let list = setExtraDay('me', '2026-12-29', 'day-0', []);
    list = setExtraDay('me', '2026-12-29', 'day-2', list);
    list = setExtraDay('me', '2026-12-31', 'day-4', list);
    expect(loadExtraDays('me', '2026-12-29')).toEqual([{ date: '2026-12-29', dayId: 'day-2' }, { date: '2026-12-31', dayId: 'day-4' }]);
    expect(loadExtraDays('me', '2026-12-30')).toHaveLength(1);
    expect(loadExtraDays('mia', '2026-12-28')).toEqual([]);
    setExtraDay('me', '2026-12-31', null, list);
    expect(loadExtraDays('me', '2026-12-30')).toEqual([]);
    kept.set('valere.extraDays.me', '{"no":1}');
    expect(loadExtraDays('me', '2026-12-28')).toEqual([]);
  });
});

describe('who can be logged for', () => {
  const member = (userId: string, displayName: string, canLogFor: boolean) => ({ userId, displayName, canLogFor });
  const social = (members: unknown[]) => {
    let asked = 0;
    const listGroups = async () => (asked++, [{ id: 'g', name: 'G', members }] as unknown as Group[]);
    return { store: { userId: 'me', social: true, listGroups } as unknown as Store, asked: () => asked };
  };

  it('is everyone in your groups but you, the ones who allow it first', async () => {
    const s = social([member('me', 'Alex Rivera', true), member('jo', 'Jo Rivera', false), member('mia', 'Mia Rivera', true)]);
    expect(await loadPeople(s.store)).toEqual([{ userId: 'mia', name: 'Mia', allowed: true }, { userId: 'jo', name: 'Jo', allowed: false }]);
    await loadPeople(s.store);
    expect(s.asked()).toBe(1);
    // Someone else signing in on this phone is asked for afresh.
    expect(await loadPeople(social([member('me', 'A', true)]).store)).toEqual([]);
  });

  it('nobody without an account, and names stay apart', async () => {
    expect(await loadPeople({ userId: 'local', social: false } as unknown as Store)).toEqual([]);
    expect(shortNames(['Sam Rivera', 'Sam Okoye', 'Mia', ' '])).toEqual(['Sam R', 'Sam O', 'Mia', 'Member']);
  });
});
