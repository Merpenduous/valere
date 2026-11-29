import { describe, expect, it } from '@jest/globals';

import { DRAFT_MAX_AGE_MS, isUsableDraft, type WorkoutDraft } from '../workout-draft';

const now = Date.parse('2026-11-29T12:00:00Z');
const draft: WorkoutDraft = {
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
