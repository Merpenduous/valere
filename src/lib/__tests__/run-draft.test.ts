import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { cleanRunDraft, clearRunDraft, loadRunDraft, RUN_DRAFT_MAX_AGE_MS, runDraftDayId, runDraftKey, type RunDraft, saveRunDraft } from '../run-draft';
import { planRunWeek } from '../run-program';
import { pause, start } from '../run-timer';
import type { RunnerProfile } from '../types';

// The phone's storage, kept in memory for the test (as in store.test.ts).
jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  },
});

const runner: RunnerProfile = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-11-16', step: 0, stepWeek: '2026-11-16' };
const run = planRunWeek(runner, null, new Date(2026, 10, 16, 9, 0)).runs[0];

const now = Date.parse('2026-11-18T12:00:00Z');
const startedAt = Date.parse('2026-11-18T11:40:00Z');
const draft: RunDraft = {
  v: 1,
  planDayId: 'day-2',
  run,
  clock: pause(start(startedAt), startedAt + 400_000),
  machine: 'outdoor',
  baseSessionId: null,
  savedAt: '2026-11-18T11:46:40.000Z',
};

beforeEach(() => kept.clear());

describe('cleanRunDraft', () => {
  it('accepts a recent draft and gives back only what it knows', () => {
    expect(cleanRunDraft(draft, now)).toEqual(draft);
    const padded = { ...draft, extra: 'x', clock: { ...draft.clock, sneaky: 1 }, run: { ...run, note: 'hi' } };
    expect(cleanRunDraft(padded, now)).toEqual(draft);
  });

  it('accepts a run that is still going and one that joins a saved workout', () => {
    const going = { ...draft, clock: start(startedAt), baseSessionId: 's1' };
    expect(cleanRunDraft(going, now)).toEqual(going);
  });

  it('survives being written to storage and read back', () => {
    expect(cleanRunDraft(JSON.parse(JSON.stringify(draft)), now)).toEqual(draft);
  });

  it('rejects a stale draft', () => {
    // Paused a moment ago, eleven hours after starting: still good.
    const late = { ...draft, savedAt: new Date(startedAt + 11 * 3_600_000).toISOString() };
    expect(cleanRunDraft(late, startedAt + RUN_DRAFT_MAX_AGE_MS)).not.toBeNull();
    expect(cleanRunDraft(late, startedAt + RUN_DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(cleanRunDraft(draft, Date.parse(draft.savedAt) + RUN_DRAFT_MAX_AGE_MS + 1)).toBeNull();
    // Saved a moment ago, but the run itself started longer ago than a draft is kept.
    const old = { ...draft, clock: start(now - RUN_DRAFT_MAX_AGE_MS - 1), savedAt: new Date(now - 1000).toISOString() };
    expect(cleanRunDraft(old, now)).toBeNull();
  });

  it('rejects a draft from the future', () => {
    expect(cleanRunDraft({ ...draft, savedAt: '2026-11-19T12:00:00Z' }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, clock: start(now + 3_600_000) }, now)).toBeNull();
  });

  it('rejects junk', () => {
    expect(cleanRunDraft(null, now)).toBeNull();
    expect(cleanRunDraft('draft', now)).toBeNull();
    expect(cleanRunDraft([draft], now)).toBeNull();
    expect(cleanRunDraft({ ...draft, v: 2 }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, planDayId: '' }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, planDayId: 7 }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, savedAt: 'yesterday' }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, machine: 'bike' }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, run: null }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, run: { ...run, blocks: [] } }, now)).toBeNull();
    expect(cleanRunDraft({ ...draft, run: { ...run, blocks: [{ reps: 1, steps: [{ kind: 'sprint', seconds: 60 }] }] } }, now)).toBeNull();
  });

  it('rejects a clock that makes no sense', () => {
    const bad = (clock: unknown) => cleanRunDraft({ ...draft, clock }, now);
    expect(bad(null)).toBeNull();
    expect(bad({ ...draft.clock, startedAt: '1' })).toBeNull();
    expect(bad({ ...draft.clock, startedAt: NaN })).toBeNull();
    expect(bad({ ...draft.clock, startedAt: 0 })).toBeNull();
    expect(bad({ ...draft.clock, pausedAt: startedAt - 1 })).toBeNull();
    expect(bad({ ...draft.clock, pausedAt: undefined })).toBeNull();
    expect(bad({ ...draft.clock, pausedTotalMs: -1 })).toBeNull();
    expect(bad({ ...draft.clock, skippedMs: Infinity })).toBeNull();
    expect(bad({ ...draft.clock, skippedMs: 7 * 3600 * 1000 })).toBeNull();
    expect(bad({ ...draft.clock, skips: 1.5 })).toBeNull();
    expect(bad({ ...draft.clock, skips: -1 })).toBeNull();
  });

  it('drops a workout id that is not a plain id', () => {
    expect(cleanRunDraft({ ...draft, baseSessionId: 12 }, now)?.baseSessionId).toBeNull();
    expect(cleanRunDraft({ ...draft, baseSessionId: 'x'.repeat(500) }, now)?.baseSessionId).toBeNull();
  });
});

describe('the draft on the phone', () => {
  it('is kept under a key that account deletion wipes, one per person logged for', () => {
    expect(runDraftKey('sam', 'me')).toBe('valere.runDraft.me.sam');
    expect(runDraftKey('me', 'me').startsWith('valere.')).toBe(true);
  });

  it('saves, loads for its own plan day only, and clears', () => {
    saveRunDraft('me', 'me', draft);
    expect([...kept.keys()]).toEqual(['valere.runDraft.me.me']);
    expect(loadRunDraft('me', 'me', 'day-2', now)).toEqual(draft);
    expect(loadRunDraft('me', 'me', 'day-4', now)).toBeNull();
    expect(loadRunDraft('sam', 'me', 'day-2', now)).toBeNull();
    expect(runDraftDayId('me', 'me', now)).toBe('day-2');
    clearRunDraft('me', 'me');
    expect(kept.size).toBe(0);
    expect(loadRunDraft('me', 'me', 'day-2', now)).toBeNull();
    expect(runDraftDayId('me', 'me', now)).toBeNull();
  });

  it('gives nothing for a stale or unreadable draft', () => {
    saveRunDraft('me', 'me', draft);
    const later = Date.parse(draft.savedAt) + RUN_DRAFT_MAX_AGE_MS + 1;
    expect(loadRunDraft('me', 'me', 'day-2', later)).toBeNull();
    expect(runDraftDayId('me', 'me', later)).toBeNull();
    kept.set('valere.runDraft.me.me', '{not json');
    expect(loadRunDraft('me', 'me', 'day-2', now)).toBeNull();
    expect(runDraftDayId('me', 'me', now)).toBeNull();
    kept.set('valere.runDraft.me.me', JSON.stringify({ ...draft, clock: { startedAt } }));
    expect(loadRunDraft('me', 'me', 'day-2', now)).toBeNull();
  });
});
