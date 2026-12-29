import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { changed } from '../changes';
import { joinSessions, loadProgress, openProgress } from '../progress-data';
import type { Store } from '../store';
import type { WorkoutSession } from '../types';

const mockBody = jest.fn(async () => ({ v: 1 as const, entries: [], custom: [] }));
const mockSleep = jest.fn(async () => []);
jest.mock('../local-storage', () => ({}));
jest.mock('../biometrics-store', () => ({ bioStoreFor: () => ({ load: () => mockBody() }) }));
jest.mock('../sleep-store', () => ({ listSleep: () => mockSleep() }));
jest.mock('../store', () => ({ MAX_SESSIONS: 3 }));

const s = (id: string, day: number, title = 'old'): WorkoutSession => ({ id, userId: 'me', loggedBy: 'me', planDayId: null, title, startedAt: new Date(2026, 11, day).toISOString(), finishedAt: null, sets: [] });
function storeWith(latest: WorkoutSession[], all: () => Promise<WorkoutSession[]> = async () => latest) {
  const listAllSessions = jest.fn(all);
  const store = { userId: 'me', social: true, listSessions: async () => latest, listAllSessions, getPlan: async () => null, getProfile: async () => null } as unknown as Store;
  return { store, listAllSessions };
}
beforeEach(() => {
  jest.clearAllMocks();
});

describe('loading Progress', () => {
  it('asks for older workouts only when there are some, and once', async () => {
    const few = storeWith([s('a', 3), s('b', 2)]);
    expect((await loadProgress(few.store)).sessions).toHaveLength(2);
    expect(few.listAllSessions).not.toHaveBeenCalled();

    const latest = [s('d', 9, 'new'), s('c', 8), s('b', 7)];
    const many = storeWith(latest, async () => [s('d', 9), s('c', 8), s('b', 7), s('a', 1)]);
    const first = await loadProgress(many.store, 0);
    expect(first.sessions.map((x) => [x.id, x.title])).toEqual([['d', 'new'], ['c', 'old'], ['b', 'old'], ['a', 'old']]);
    await loadProgress(many.store, 60_000);
    expect(many.listAllSessions).toHaveBeenCalledTimes(1);
    changed('workouts');
    await loadProgress(many.store, 61_000);
    expect(many.listAllSessions).toHaveBeenCalledTimes(2);
    await loadProgress(many.store, 61_000 + 11 * 60_000);
    expect(many.listAllSessions).toHaveBeenCalledTimes(3);
  });
  it('drops a workout deleted since the older ones were read', () => {
    expect(joinSessions([s('d', 9), s('b', 7)], [s('d', 9), s('c', 8), s('b', 7), s('a', 1)]).map((x) => x.id)).toEqual(['d', 'b', 'a']);
  });
  it('still shows the latest workouts when the older ones, the body numbers or the nights can’t be read', async () => {
    mockBody.mockRejectedValueOnce(new Error('no'));
    mockSleep.mockRejectedValueOnce(new Error('no'));
    const { store } = storeWith([s('c', 8), s('b', 7), s('a', 6)], async () => Promise.reject(new Error('no')));
    expect(await loadProgress(store)).toMatchObject({ body: null, sleep: null, partial: true, sessions: [{ id: 'c' }, { id: 'b' }, { id: 'a' }] });
    // The failure isn't kept.
    expect((await loadProgress(store)).body).not.toBeNull();
  });
  it('reads weigh-ins and nights again after one is saved, and never shows one person’s to another', async () => {
    const one = storeWith([]);
    await loadProgress(one.store, 0);
    await loadProgress(one.store, 1000);
    expect([mockBody.mock.calls.length, mockSleep.mock.calls.length]).toEqual([1, 1]);
    changed('body');
    await loadProgress(one.store, 2000);
    expect([mockBody.mock.calls.length, mockSleep.mock.calls.length]).toEqual([2, 1]);
    await loadProgress(storeWith([]).store, 3000);
    expect([mockBody.mock.calls.length, mockSleep.mock.calls.length]).toEqual([3, 2]);
  });
  it('opens an exercise from what Progress just showed, unless something was logged since', async () => {
    const { store } = storeWith([s('a', 1)]);
    const shown = await loadProgress(store, 0);
    expect(await openProgress(store, 5000)).toBe(shown);
    changed('profile');
    const again = await openProgress(store, 6000);
    expect(again).not.toBe(shown);
    changed('workouts');
    expect(await openProgress(store, 7000)).not.toBe(again);
  });
});
