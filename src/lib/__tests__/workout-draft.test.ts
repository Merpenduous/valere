import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { PlanDay, PlanExercise } from '../types';
import { clearDraft, DRAFT_MAX_AGE_MS, draftKey, isUsableDraft, loadDraft, pausedDays, saveDraft, type WorkoutDraftV1, type WorkoutDraftV2 } from '../workout-draft';
import { doLater, setsDone, startFlow, swapMove, toggleSet, toShort } from '../workout-flow';

// The phone's storage, kept in memory for the test (as in run-draft.test.ts).
jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
  },
});
beforeEach(() => kept.clear());

const now = Date.parse('2026-11-29T12:00:00Z');
const draft: WorkoutDraftV1 = {
  v: 1,
  planDayId: 'day-a',
  exercises: ['Goblet squat', 'Plank'],
  sessionId: 's1',
  startedAt: '2026-11-29T11:30:00Z',
  elapsedSeconds: 600,
  index: 1,
  state: [
    { effort: 'right', rows: [{ weightLb: 25, reps: 10, done: true }] },
    { effort: null, rows: [{ weightLb: null, reps: 30, done: false }] },
  ],
  savedAt: '2026-11-29T11:45:00Z',
};

describe('isUsableDraft', () => {
  it('accepts a recent draft for the same day', () => {
    expect(isUsableDraft(draft, 'day-a', draft.exercises, now)).toBe(true);
  });
  it('rejects a draft for another day', () => {
    expect(isUsableDraft(draft, 'day-b', draft.exercises, now)).toBe(false);
  });
  it('rejects a draft when the day’s exercises changed', () => {
    expect(isUsableDraft(draft, 'day-a', ['Goblet squat', 'Side plank'], now)).toBe(false);
  });
  it('rejects a stale draft', () => {
    expect(isUsableDraft(draft, 'day-a', draft.exercises, Date.parse(draft.savedAt) + DRAFT_MAX_AGE_MS + 1)).toBe(false);
  });
  it('rejects junk', () => {
    expect(isUsableDraft(null, 'day-a', draft.exercises, now)).toBe(false);
    expect(isUsableDraft({ ...draft, index: 5 }, 'day-a', draft.exercises, now)).toBe(false);
    expect(isUsableDraft({ ...draft, v: 2 }, 'day-a', draft.exercises, now)).toBe(false);
  });
});

const move = (name: string): PlanExercise => ({ name, sets: 2, reps: 10, startWeightLb: 20, cue: '' });
const day: PlanDay = { id: 'day-a', dayOfWeek: 0, title: 'A', exercises: [move('Goblet squat'), move('Plank')] };
const load = (e: PlanExercise) => ({ weightLb: e.startWeightLb, reps: e.reps });
const v2 = (flow = startFlow(day, load)): WorkoutDraftV2 => ({
  v: 2,
  planDayId: 'day-a',
  sessionId: 's1',
  startedAt: draft.startedAt,
  elapsedSeconds: 600,
  flow,
  savedAt: draft.savedAt,
});

describe('resuming', () => {
  it('picks up a draft saved by an older version of the app', () => {
    localStorage.setItem(draftKey('u', 'u'), JSON.stringify(draft));
    const got = loadDraft('u', 'u', day, now);
    expect(got).toMatchObject({ sessionId: 's1', elapsedSeconds: 600, flow: { index: 1, short: false, planNames: ['Goblet squat', 'Plank'] } });
    expect(got?.flow.items[0]).toEqual({ exercise: day.exercises[0], slot: 0, effort: 'right', rows: draft.state[0].rows });
    expect(pausedDays('u', 'u', [day], now)).toEqual(['day-a']);
  });
  it('brings back swaps, moves put off and the short version just as they were', () => {
    const swapped = swapMove(toggleSet(startFlow(day, load), 0), move('Leg press'), load);
    for (const flow of [swapped, doLater(swapped), toShort(swapped)]) {
      saveDraft('u', 'u', v2(flow));
      const got = loadDraft('u', 'u', day, now);
      expect(got?.flow).toEqual(flow);
      expect(setsDone(got!.flow)).toBe(1);
      expect(pausedDays('u', 'u', [day], now)).toEqual(['day-a']);
    }
  });
  it('drops a new draft that is for another plan, too old or damaged', () => {
    const names = ['Goblet squat', 'Plank'];
    expect(isUsableDraft(v2(), 'day-a', names, now)).toBe(true);
    expect(isUsableDraft(v2(), 'day-b', names, now)).toBe(false);
    expect(isUsableDraft(v2(), 'day-a', ['Goblet squat', 'Dead bug'], now)).toBe(false);
    expect(isUsableDraft(v2({ ...startFlow(day, load), index: 2 }), 'day-a', names, now)).toBe(false);
    expect(isUsableDraft(v2({ ...startFlow(day, load), items: [] }), 'day-a', names, now)).toBe(false);
    expect(isUsableDraft({ ...v2(), flow: { ...startFlow(day, load), items: [{ rows: [] }] } }, 'day-a', names, now)).toBe(false);
    saveDraft('u', 'u', v2());
    expect(pausedDays('u', 'u', [day], Date.parse(draft.savedAt) + DRAFT_MAX_AGE_MS + 1)).toEqual([]);
  });
  it('keeps a paused workout when another day is started', () => {
    // Monday's missed workout, left part-way, and then Wednesday's own.
    const wednesday: PlanDay = { ...day, id: 'day-w' };
    saveDraft('u', 'u', v2(toggleSet(startFlow(day, load), 0)));
    saveDraft('u', 'u', { ...v2(startFlow(wednesday, load)), planDayId: 'day-w', sessionId: 's2' });
    expect(pausedDays('u', 'u', [day, wednesday], now)).toEqual(['day-a', 'day-w']);
    clearDraft('u', 'u', 'day-w');
    expect(pausedDays('u', 'u', [day, wednesday], now)).toEqual(['day-a']);
    expect(setsDone(loadDraft('u', 'u', day, now)!.flow)).toBe(1);
  });
  it('does not bring an old-style draft back once its day is saved or cleared', () => {
    localStorage.setItem(draftKey('u', 'u'), JSON.stringify(draft));
    clearDraft('u', 'u', 'day-b');
    expect(loadDraft('u', 'u', day, now)).not.toBeNull();
    saveDraft('u', 'u', v2());
    expect(kept.has(draftKey('u', 'u'))).toBe(false);
    localStorage.setItem(draftKey('u', 'u'), JSON.stringify(draft));
    clearDraft('u', 'u', 'day-a');
    expect(loadDraft('u', 'u', day, now)).toBeNull();
  });
});
