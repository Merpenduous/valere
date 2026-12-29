import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { Backend } from '../firebase';
import { coachFrom, FirestoreStore, LocalStore } from '../store';
import type { CardioEntry, OnboardingAnswers, PlanRun, RunDetail, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

// The phone's storage, kept in memory for the test.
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

// Firestore, reduced to a list of what was written where. No network, no emulator.
type Write = { path: string; data: Record<string, unknown> };
const mockWrites: Write[] = [];
jest.mock('firebase/firestore', () => {
  const at = (first: { path?: string }, rest: string[]) => ({ path: [first?.path, ...rest].filter(Boolean).join('/') });
  return {
    // A document made from a collection alone gets an id from Firestore; here it keeps the collection's path.
    doc: (first: { path?: string }, ...rest: string[]) => at(first, rest),
    collection: (first: { path?: string }, ...rest: string[]) => at(first, rest),
    writeBatch: () => ({
      set: (r: { path: string }, data: Record<string, unknown>) => void mockWrites.push({ path: r.path, data }),
      delete: () => undefined,
      commit: async () => undefined,
    }),
    setDoc: async (r: { path: string }, data: Record<string, unknown>) => void mockWrites.push({ path: r.path, data }),
    serverTimestamp: () => 'now',
    Timestamp: class {},
  };
});
jest.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: {} }) }));

const run: RunDetail = {
  kind: 'long',
  source: 'gps',
  effort: 'right',
  notes: 'Cold start, good finish.',
  plannedMinutes: 40,
  stepsDone: 3,
  stepsTotal: 3,
  movingSec: 2300,
  splits: [
    { mi: 1, sec: 610 },
    { mi: 2, sec: 600 },
  ],
};
const logged: CardioEntry = { machine: 'outdoor', durationSec: 2400, distance: 3.9, avgHeartRate: 150, run };
const session: WorkoutSession = {
  id: 's1',
  userId: 'local',
  loggedBy: 'local',
  planDayId: 'day-5',
  title: 'Long run',
  startedAt: '2026-11-21T13:00:00.000Z',
  finishedAt: '2026-11-21T13:40:00.000Z',
  sets: [],
  cardio: [logged],
};
const planRun: PlanRun = {
  kind: 'long',
  blocks: [
    { reps: 1, steps: [{ kind: 'warmup', seconds: 300 }] },
    { reps: 1, steps: [{ kind: 'run', seconds: 1800 }] },
    { reps: 1, steps: [{ kind: 'cooldown', seconds: 300 }] },
  ],
  distanceMi: null,
  week: 4,
  of: 10,
};
const plan: WeeklyPlan = {
  weekStart: '2026-11-16',
  rationale: 'r',
  source: 'rules',
  days: [{ id: 'day-5', dayOfWeek: 5, title: 'Long run', exercises: [], cardio: [{ machine: 'outdoor', name: 'Long run 30 min', minutes: 40, inclinePct: null, cue: 'Easy.', run: planRun }] }],
};
const runner: RunnerProfile = {
  goal: '10k',
  ability: 'run_15min',
  runsPerWeek: 3,
  runDays: [1, 3, 5],
  longRunDay: 5,
  raceDate: '2027-03-14',
  surface: 'outdoor',
  startedOn: '2026-11-02',
  step: 3,
  stepWeek: '2026-11-23',
  lighter: true,
};
const answers: OnboardingAnswers = { goals: ['health'], experience: 'new', birthYear: 1980, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: ['knees'], runner };

/** A run with things on it that must not be saved, and a run on a machine that can't have one. */
const dirty: WorkoutSession = {
  ...session,
  id: 's2',
  cardio: [
    { machine: 'treadmill', durationSec: 1200, run: { kind: 'easy', source: 'timer', effort: 'max', notes: '  ', route: [[1, 2]] } as unknown as RunDetail },
    { machine: 'bike', durationSec: 600, run },
  ],
};
const dirtyCleaned: CardioEntry[] = [
  { machine: 'treadmill', durationSec: 1200, run: { kind: 'easy', source: 'timer' } },
  { machine: 'bike', durationSec: 600 },
];

beforeEach(() => {
  kept.clear();
  mockWrites.length = 0;
});

describe('demo store on the phone', () => {
  const store = new LocalStore();

  it('keeps every run detail on a saved workout', async () => {
    await store.saveSession(session);
    expect(await store.listSessions()).toEqual([session]);
    expect(await store.listAllSessions()).toEqual([session]);
  });

  it('keeps run details when a workout is edited', async () => {
    await store.saveSession(session);
    const edited = { ...session, cardio: [{ ...logged, distance: 4 }] };
    await store.updateSession(edited);
    expect(await store.listSessions()).toEqual([edited]);
  });

  it('checks run details the same way an account does', async () => {
    await store.saveSession(dirty);
    expect((await store.listSessions())[0].cardio).toEqual(dirtyCleaned);
  });

  it('keeps and checks run details on imported workouts', async () => {
    await store.importSessions([{ ...session, userId: 'someone', loggedBy: 'someone' }, dirty]);
    const all = await store.listSessions();
    expect(all[0]).toEqual(session);
    expect(all[1].cardio).toEqual(dirtyCleaned);
  });

  it('keeps the planned run on a plan', async () => {
    await store.savePlan(plan);
    expect(await store.getPlan()).toEqual(plan);
  });

  it('keeps the running program on the profile, and out of the coaching basics', async () => {
    await store.saveProfile('Sam', answers);
    expect((await store.getProfile())?.answers).toEqual(answers);
    const coach = await store.getCoachProfile();
    expect(coach).toEqual({ birthYear: 1980, experience: 'new', goals: ['health'], limitations: ['knees'] });
  });

  it('uses only valere. keys, which deleting the account wipes', async () => {
    await store.saveSession(session);
    await store.savePlan(plan);
    await store.saveProfile('Sam', answers);
    expect([...kept.keys()].sort()).toEqual(['valere.plan', 'valere.profile', 'valere.sessions']);
  });
});

describe('what groups can read about you', () => {
  it('never copies the running program into the shared coaching basics', () => {
    const coach = coachFrom(answers)!;
    expect(Object.keys(coach).sort()).toEqual(['birthYear', 'experience', 'goals', 'limitations']);
    expect(JSON.stringify(coach)).not.toMatch(/runner|10k|raceDate|2027/);
    expect(coachFrom(null)).toBeNull();
  });
});

describe('account store writes', () => {
  const store = new FirestoreStore({ db: { path: '' } } as unknown as Backend, 'u1');
  const mine = { ...session, userId: 'u1', loggedBy: 'u1' };
  const sessionDoc = (id: string) => mockWrites.find((w) => w.path === `users/u1/sessions/${id}`)?.data;

  it('saves every run detail on a workout, and none of it in the summary groups see', async () => {
    await store.saveSession(mine);
    expect(sessionDoc('s1')?.cardio).toEqual([logged]);
    const activity = mockWrites.find((w) => w.path === 'users/u1/activity/s1')!.data;
    expect(Object.keys(activity).sort()).toEqual(['finishedAt', 'loggedBy', 'startedAt']);
  });

  it('marks something logged on the spot in both places, by nothing but the mark in the summary', async () => {
    await store.saveSession({ ...mine, id: 's9', planDayId: null, title: 'Family walk', cardio: [{ machine: 'other', name: 'Family walk', durationSec: 2700 }], extra: true });
    expect(sessionDoc('s9')).toMatchObject({ extra: true, title: 'Family walk', planDayId: null });
    const activity = mockWrites.find((w) => w.path === 'users/u1/activity/s9')!.data;
    expect(Object.keys(activity).sort()).toEqual(['extra', 'finishedAt', 'loggedBy', 'startedAt']);
    await store.saveSession(mine);
    expect(sessionDoc('s1')).toBeDefined();
    expect(sessionDoc('s1')).not.toHaveProperty('extra');
  });

  it('keeps run details when a workout is edited or imported', async () => {
    await store.updateSession({ ...mine, cardio: [{ ...logged, distance: 4 }] });
    expect(sessionDoc('s1')?.cardio).toEqual([{ ...logged, distance: 4 }]);
    mockWrites.length = 0;
    await store.importSessions([mine]);
    expect(sessionDoc('s1')?.cardio).toEqual([logged]);
  });

  it('checks run details on the way in and writes no blanks', async () => {
    await store.saveSession({ ...dirty, userId: 'u1' });
    const cardio = sessionDoc('s2')?.cardio as CardioEntry[];
    expect(cardio).toEqual(dirtyCleaned);
    expect(Object.keys(cardio[0].run!)).toEqual(['kind', 'source']);
    expect(cardio[1]).not.toHaveProperty('run');
  });

  it('saves the planned run with the plan', async () => {
    await store.savePlan(plan);
    expect(mockWrites.find((w) => w.path === 'users/u1/plans')?.data.plan).toEqual(plan);
  });

  it('saves the running program in the private profile only', async () => {
    await store.saveProfile('Sam', answers);
    expect(mockWrites.find((w) => w.path === 'users/u1/private/profile')?.data.answers).toEqual(answers);
    const coach = mockWrites.find((w) => w.path === 'users/u1/coach/basics')!.data;
    expect(coach).toEqual({ birthYear: 1980, experience: 'new', goals: ['health'], limitations: ['knees'], updatedAt: 'now' });
    const user = mockWrites.find((w) => w.path === 'users/u1')!.data;
    // How many workouts are planned is saved with the plan, never from the answers.
    expect(user).toEqual({ displayName: 'Sam' });
  });

  it('deletes the plan by putting an empty one on top, and tells partners none is planned', async () => {
    mockWrites.length = 0;
    await store.deletePlan();
    const top = mockWrites.find((w) => w.path === 'users/u1/plans')!.data;
    expect(top).toEqual({ plan: null, weekStart: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), createdAt: 'now' });
    expect(mockWrites.find((w) => w.path === 'users/u1')?.data).toEqual({ plannedPerWeek: 0 });
    expect(mockWrites).toHaveLength(2);
  });
});
