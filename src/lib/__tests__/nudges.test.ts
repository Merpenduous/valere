import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { Backend } from '../firebase';
import { couldUseNudge, dismissedKey, dismissNudges, loadDismissed, newestPerSender, nextTrainingDay, type Nudge, nudgedToday, nudgeTitle, openNudges, rememberNudged, trainTogetherMessage } from '../nudges';
import { FirestoreStore, LocalStore } from '../store';
import type { PlanDay, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
});

// Firestore, reduced to a few documents and the questions asked of them.
const mockQueries: { path: string; parts: unknown[] }[] = [];
let mockGroups: { id: string; memberIds: string[]; nudges: { id: string; data: Record<string, unknown> }[] | 'refused' }[] = [];
const mockNames: Record<string, string> = {};
jest.mock('firebase/firestore', () => {
  class Timestamp {
    d: Date;
    constructor(d: Date) {
      this.d = d;
    }
    toDate() {
      return this.d;
    }
    static fromDate(d: Date) {
      return new Timestamp(d);
    }
  }
  const path = (first: { path?: string }, rest: string[]) => ({ path: [first?.path, ...rest].filter(Boolean).join('/') });
  return {
    Timestamp,
    collection: (first: { path?: string }, ...rest: string[]) => path(first, rest),
    doc: (first: { path?: string }, ...rest: string[]) => path(first, rest),
    where: (...x: unknown[]) => ['where', ...x],
    orderBy: (...x: unknown[]) => ['orderBy', ...x],
    limit: (x: number) => ['limit', x],
    query: (c: { path: string }, ...parts: unknown[]) => {
      mockQueries.push({ path: c.path, parts });
      return c;
    },
    getDocs: async (q: { path: string }) => {
      if (q.path === 'groups') return { docs: mockGroups.map((g) => ({ id: g.id, data: () => ({ name: g.id, memberIds: g.memberIds }) })) };
      const g = mockGroups.find((x) => q.path === `groups/${x.id}/nudges`);
      if (!g || g.nudges === 'refused') throw new Error('permission-denied');
      return { docs: g.nudges.map((x) => ({ id: x.id, data: () => x.data })) };
    },
    getDoc: async (r: { path: string }) => {
      const name = mockNames[r.path.replace('users/', '')];
      if (name === undefined) throw new Error('permission-denied');
      return { data: () => ({ displayName: name }) };
    },
  };
});
jest.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: {} }) }));

const now = new Date(2026, 10, 26, 12, 0); // Thursday
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const nudge = (id: string, from: string, hours: number, extra: Partial<Nudge> = {}): Nudge => ({ id, groupId: 'g', from, name: from, at: ago(hours).toISOString(), ...extra });
const trained = (hours: number): WorkoutSession => ({ id: `s${hours}`, userId: 'me', loggedBy: 'me', planDayId: null, title: 'W', startedAt: ago(hours + 1).toISOString(), finishedAt: ago(hours).toISOString(), sets: [] });

beforeEach(() => {
  kept.clear();
  mockQueries.length = 0;
  mockGroups = [];
});

describe('nudges to show', () => {
  it('are to me, from the last three days, the newest from each person', () => {
    const all = [
      { id: 'old', from: 'sam', to: 'me', at: ago(80).toISOString() },
      { id: 'sam1', from: 'sam', to: 'me', at: ago(30).toISOString() },
      { id: 'sam2', from: 'sam', to: 'me', at: ago(2).toISOString() },
      { id: 'pri', from: 'priya', to: 'me', at: ago(10).toISOString() },
      { id: 'other', from: 'sam', to: 'priya', at: ago(1).toISOString() },
      { id: 'mine', from: 'me', to: 'me', at: ago(1).toISOString() },
      { id: 'bad', from: 'lee', to: 'me', at: 'x' },
    ];
    expect(newestPerSender(all, 'me', now).map((x) => x.id)).toEqual(['sam2', 'pri']);
  });

  it('go away once they trained since, were put away, or trained today', () => {
    const list = [nudge('a', 'Sam', 20), nudge('b', 'Priya', 50)];
    expect(openNudges(list, [], [], now)).toEqual(list);
    expect(openNudges(list, [trained(30)], [], now).map((x) => x.id)).toEqual(['a']);
    expect(openNudges(list, [{ ...trained(18), finishedAt: null }], [], now)).toHaveLength(2);
    expect(openNudges(list, [], ['a'], now).map((x) => x.id)).toEqual(['b']);
    // Nudged an hour ago, but this morning's workout is done.
    expect(openNudges([nudge('c', 'Sam', 1)], [trained(3)], [], now)).toEqual([]);
  });

  it('name who sent them', () => {
    expect(nudgeTitle([{ name: 'Sam Rivera' }])).toBe('Sam says it’s time to train');
    expect(nudgeTitle([{ name: 'Sam' }, { name: 'Priya' }])).toBe('Sam and Priya say it’s time to train');
    expect(nudgeTitle([{ name: 'Sam' }, { name: 'Priya' }, { name: ' ' }])).toBe('Sam and 2 others say it’s time to train');
  });
});

describe('reading nudges from a group', () => {
  const store = () => new FirestoreStore({ db: {}, functions: {} } as unknown as Backend, 'me');
  // The same class the store checks against.
  const { Timestamp } = jest.requireMock<{ Timestamp: { fromDate(d: Date): unknown } }>('firebase/firestore');
  const sent = (id: string, from: string, to: string, hours: number) => ({ id, data: { from, to, createdAt: Timestamp.fromDate(ago(hours)) } });

  it('asks by time alone, so no index has to be added, and picks out mine', async () => {
    mockNames.sam = 'Sam';
    mockGroups = [{ id: 'g1', memberIds: ['me', 'sam', 'priya'], nudges: [sent('1', 'sam', 'priya', 1), sent('2', 'sam', 'me', 2), { id: '3', data: { from: 'sam', to: 'me', createdAt: null } }] }];
    expect(await store().listNudges(now)).toEqual([{ id: '2', groupId: 'g1', from: 'sam', name: 'Sam', at: ago(2).toISOString() }]);
    const { parts } = mockQueries.find((q) => q.path === 'groups/g1/nudges')!;
    expect(parts).toEqual([['where', 'createdAt', '>=', expect.anything()], ['orderBy', 'createdAt', 'desc'], ['limit', 50]]);
  });

  it('carries on past a group or a name it can’t read, and leaves out people who left', async () => {
    mockGroups = [
      { id: 'closed', memberIds: ['me', 'sam'], nudges: 'refused' },
      { id: 'g2', memberIds: ['me', 'hidden'], nudges: [sent('4', 'hidden', 'me', 5), sent('5', 'gone', 'me', 1)] },
    ];
    expect(await store().listNudges(now)).toEqual([{ id: '4', groupId: 'g2', from: 'hidden', name: 'Your partner', at: ago(5).toISOString() }]);
  });

  it('is empty without an account', async () => {
    expect(await new LocalStore().listNudges()).toEqual([]);
  });
});

describe('who could use a nudge', () => {
  const on = (dow: number, hour = 9) => new Date(2026, 10, 23 + dow, hour, 0);
  const m = (workoutsThisWeek: number, plannedThisWeek: number, lastWorkoutAt: string | null = null) => ({ workoutsThisWeek, plannedThisWeek, lastWorkoutAt });
  const week = (planned: number, done: number) => [0, 1, 2, 3, 4, 5, 6].map((d) => couldUseNudge(m(done, planned), on(d)));

  it('nobody early in the week, then only as days go by', () => {
    expect(week(3, 0)).toEqual([false, false, false, true, true, true, true]);
    expect(week(3, 1)).toEqual([false, false, false, false, false, true, true]);
    expect(week(3, 2)).toEqual([false, false, false, false, false, false, false]);
    expect(week(5, 0)).toEqual([false, false, true, true, true, true, true]);
    expect(week(0, 0)).toEqual(Array(7).fill(false));
  });

  it('not someone who trained today', () => {
    expect(couldUseNudge(m(1, 5, on(5, 7).toISOString()), on(5, 20))).toBe(false);
    expect(couldUseNudge(m(1, 5, on(4, 7).toISOString()), on(5, 20))).toBe(true);
  });
});

describe('what the phone remembers', () => {
  it('one nudge per person per day', () => {
    expect(nudgedToday('me', now)).toEqual([]);
    rememberNudged('me', 'sam', now);
    expect(rememberNudged('me', 'sam', now)).toEqual(['sam']);
    expect(rememberNudged('me', 'priya', now)).toEqual(['sam', 'priya']);
    expect(nudgedToday('me', new Date(2026, 10, 26, 23, 59))).toEqual(['sam', 'priya']);
    expect(nudgedToday('me', new Date(2026, 10, 27, 0, 1))).toEqual([]);
    expect(nudgedToday('someone', now)).toEqual([]);
  });

  it('nudges put away, without growing for ever', () => {
    dismissNudges('me', ['a', 'b']);
    expect(dismissNudges('me', ['b', 'c'])).toEqual(['a', 'b', 'c']);
    expect(loadDismissed('me')).toEqual(['a', 'b', 'c']);
    expect(dismissNudges('me', Array.from({ length: 80 }, (_, i) => `n${i}`))).toHaveLength(50);
    kept.set(dismissedKey('me'), '{oops');
    expect(loadDismissed('me')).toEqual([]);
  });
});

describe('planning a workout together', () => {
  const day = (dow: number, liftsToo = true): PlanDay => ({ id: `day-${dow}`, dayOfWeek: dow, title: 'Full body', exercises: liftsToo ? [{ name: 'Plank', sets: 1, reps: 30, startWeightLb: null, cue: '' }] : [], cardio: [] });
  const plan = { days: [day(0), day(3), day(4)] };

  it('names their next training day', () => {
    expect(trainTogetherMessage(plan, now, false)).toMatch(/^Want to train together today\?/);
    expect(trainTogetherMessage(plan, now, true)).toMatch(/together tomorrow\?/);
    expect(trainTogetherMessage(plan, new Date(2026, 10, 27, 9, 0), true)).toMatch(/together on Monday\?/);
    expect(trainTogetherMessage({ days: [day(3)] }, now, true)).toMatch(/together next Thursday\?/);
    expect(trainTogetherMessage(null, now, false)).toMatch(/this week\?/);
  });

  it('prefers lifting days to run days', () => {
    expect(nextTrainingDay({ days: [day(3, false), day(5)] }, now, false)).toMatchObject({ inDays: 2 });
    expect(nextTrainingDay({ days: [day(3, false)] }, now, false)).toMatchObject({ inDays: 0 });
    expect(nextTrainingDay({ days: [] }, now, false)).toBeNull();
  });
});
