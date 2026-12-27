import { describe, expect, it } from '@jest/globals';

import {
  buildSessions,
  exerciseSuggestions,
  GROUP_DRAFT_MAX_AGE_MS,
  type GroupLogDraft,
  isOn,
  isUsableGroupDraft,
  newGroupDraft,
  partnerCandidates,
  startingRows,
  toggleOn,
} from '../group-log';
import { DEFAULT_SHARING, type Group, type GroupMember, type WorkoutSession } from '../types';

const member = (userId: string, displayName: string, canLogFor: boolean): GroupMember => ({
  userId,
  displayName,
  canLogFor,
  sharing: { ...DEFAULT_SHARING, log: canLogFor },
  workoutsThisWeek: 0,
  plannedThisWeek: 3,
  lastWorkoutAt: null,
  todayStatus: '',
});
const group = (id: string, members: GroupMember[]): Group => ({
  id,
  name: id,
  inviteCode: 'X',
  members,
  mySharing: { ...DEFAULT_SHARING, log: true },
});

describe('partnerCandidates', () => {
  it('lists me first, then allowed partners, then partners who have not opted in', () => {
    const groups = [
      group('Crew', [member('me', 'Me', true), member('cat', 'Cat', false), member('zed', 'Zed', true)]),
      group('Family', [member('me', 'Me', true), member('ben', 'Ben', true)]),
    ];
    expect(partnerCandidates(groups, 'me').map((c) => [c.userId, c.allowed])).toEqual([
      ['me', true],
      ['ben', true],
      ['zed', true],
      ['cat', false],
    ]);
  });
  it('allows someone who is in a family with me even if they have not opted in on our crew', () => {
    const groups = [
      group('Crew', [member('me', 'Me', true), member('ben', 'Ben', false)]),
      group('Family', [member('me', 'Me', true), member('ben', 'Ben', true)]),
    ];
    const ben = partnerCandidates(groups, 'me').find((c) => c.userId === 'ben');
    expect(ben).toMatchObject({ allowed: true, via: 'Family' });
  });
});

const history: WorkoutSession[] = [
  {
    id: 'a',
    userId: 'ben',
    loggedBy: 'ben',
    planDayId: null,
    title: 'Full body',
    startedAt: '2026-11-25T10:00:00Z',
    finishedAt: '2026-11-25T10:40:00Z',
    sets: [
      { exercise: 'Bench press', setIndex: 0, weightLb: 95, reps: 8, effort: 'right' },
      { exercise: 'Push-up', setIndex: 0, weightLb: null, reps: 12, effort: null },
    ],
  },
];

describe('startingRows', () => {
  it('starts from the person’s last weight and reps, or one step up once it’s due', () => {
    const on = (day: string) => startingRows(history, 'Bench press', undefined, null, new Date(`${day}T12:00:00Z`));
    // Held at 95 until enough days pass since Nov 25, then Val adds 5. After weeks away the first workout back is lighter.
    for (const [day, weight] of [['2026-11-27', 95], ['2026-12-02', 100], ['2026-12-26', 85]] as const) {
      const rows = on(day);
      expect(rows).toHaveLength(3);
      expect(rows.every((r) => r.reps === 8 && !r.done && r.weightLb === weight)).toBe(true);
    }
  });
  it('uses the person’s age when it’s shared', () => {
    const plan = { name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' };
    expect(startingRows([], 'Goblet squat', plan, { birthYear: 1950 })[0].weightLb).toBe(15);
  });
  it('uses the plan when there is no history, and 0 (bodyweight) when there is no weight', () => {
    expect(startingRows([], 'Goblet squat', { name: 'Goblet squat', sets: 2, reps: 12, startWeightLb: 20, cue: '' })).toHaveLength(2);
    expect(startingRows([], 'Goblet squat', { name: 'Goblet squat', sets: 2, reps: 12, startWeightLb: 20, cue: '' })[0].weightLb).toBe(20);
    expect(startingRows([], 'Plank')[0].weightLb).toBe(0);
  });
});

describe('exerciseSuggestions', () => {
  it('puts the plan first, adds recent exercises, and skips ones already added', () => {
    expect(exerciseSuggestions(['Goblet squat', 'Bench press'], [history], ['bench press'])).toEqual(['Goblet squat', 'Push-up']);
  });
});

const draft: GroupLogDraft = {
  v: 1,
  loggedBy: 'me',
  startedAt: '2026-11-29T11:00:00Z',
  people: [
    { userId: 'me', name: 'You' },
    { userId: 'ben', name: 'Ben' },
    { userId: 'cat', name: 'Cat' },
  ],
  exercises: ['Bench press', 'Push-up'],
  current: 1,
  entries: {
    'Bench press': {
      me: [
        { weightLb: 135, reps: 5, done: true },
        { weightLb: 135, reps: 5, done: false },
      ],
      ben: [{ weightLb: 95, reps: 8, done: true }],
      cat: [{ weightLb: 65, reps: 10, done: false }],
    },
    'Push-up': { me: [{ weightLb: 0, reps: 20, done: true }], ben: [], cat: [] },
  },
  sessionIds: { me: 's-me', ben: 's-ben', cat: 's-cat' },
  savedAt: '2026-11-29T11:30:00Z',
};

describe('buildSessions', () => {
  const { sessions } = buildSessions(draft, '2026-11-29T11:45:00Z');
  it('makes one workout per person who did a set, in their own history, logged by the phone owner', () => {
    expect(sessions.map((s) => [s.id, s.userId, s.loggedBy])).toEqual([
      ['s-me', 'me', 'me'],
      ['s-ben', 'ben', 'me'],
    ]);
  });
  it('keeps only done sets and saves 0 lb as bodyweight', () => {
    expect(sessions[0].sets).toEqual([
      { exercise: 'Bench press', setIndex: 0, weightLb: 135, reps: 5, effort: null },
      { exercise: 'Push-up', setIndex: 0, weightLb: null, reps: 20, effort: null },
    ]);
    expect(sessions[0].cardio).toEqual([]);
  });
  it('adds each person’s cardio, and saves cardio-only partners too', () => {
    const withCardio: GroupLogDraft = {
      ...draft,
      cardio: {
        ben: { machine: 'treadmill', time: '20', values: { inclinePct: '8', avgHeartRate: '130' } },
        cat: { machine: 'bike', time: '15', values: {} },
        me: { machine: 'treadmill', time: '', values: {} },
      },
    };
    const res = buildSessions(withCardio, '2026-11-29T11:45:00Z');
    expect(res.errors).toEqual([]);
    expect(res.sessions.map((s) => [s.userId, s.cardio?.length ?? 0])).toEqual([
      ['me', 0],
      ['ben', 1],
      ['cat', 1],
    ]);
    expect(res.sessions[1].cardio?.[0]).toEqual({ machine: 'treadmill', durationSec: 1200, inclinePct: 8, avgHeartRate: 130 });
    expect(res.sessions[2].sets).toEqual([]);
  });
  it('never saves run details from a partner workout, whatever the draft carries', () => {
    const run = { kind: 'easy' as const, source: 'manual' as const, plannedMinutes: 30 };
    const withRuns: GroupLogDraft = {
      ...draft,
      cardio: {
        ben: { machine: 'outdoor', time: '30', values: { distance: '3' }, run },
        cat: { machine: 'bike', time: '30', values: {}, run },
      },
    };
    const res = buildSessions(withRuns, '2026-11-29T11:45:00Z');
    expect(res.errors).toEqual([]);
    // Runs are not logged with partners: a planned run belongs to the phone owner's program, so nobody is saved with it.
    expect(res.sessions.find((s) => s.userId === 'ben')?.cardio).toEqual([{ machine: 'outdoor', durationSec: 1800, distance: 3 }]);
    expect(res.sessions.find((s) => s.userId === 'cat')?.cardio).toEqual([{ machine: 'bike', durationSec: 1800 }]);
  });
  it('saves nothing while someone’s cardio needs fixing, and says whose', () => {
    const bad: GroupLogDraft = { ...draft, cardio: { ben: { machine: 'treadmill', time: 'abc', values: {} } } };
    const res = buildSessions(bad, '2026-11-29T11:45:00Z');
    expect(res.sessions).toEqual([]);
    expect(res.errors[0]).toMatch(/^Ben: /);
  });
});

describe('isUsableGroupDraft', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  it('accepts a recent draft from this phone owner', () => {
    expect(isUsableGroupDraft(draft, 'me', now)).toBe(true);
  });
  it('rejects someone else’s draft, an old one, or a broken one', () => {
    expect(isUsableGroupDraft(draft, 'ben', now)).toBe(false);
    expect(isUsableGroupDraft(draft, 'me', Date.parse(draft.savedAt) + GROUP_DRAFT_MAX_AGE_MS + 1)).toBe(false);
    expect(isUsableGroupDraft({ ...draft, sessionIds: { me: 's-me' } }, 'me', now)).toBe(false);
    expect(isUsableGroupDraft({ ...draft, current: 5 }, 'me', now)).toBe(false);
  });
});

describe('choosing who does each exercise', () => {
  it('starts with the plan day’s exercises, everyone on, each at their own weight', () => {
    let n = 0;
    const d = newGroupDraft({
      loggedBy: 'me',
      people: [
        { userId: 'me', name: 'You' },
        { userId: 'ben', name: 'Ben' },
      ],
      plan: [
        { name: 'Bench press', sets: 2, reps: 8, startWeightLb: 45, cue: '' },
        { name: 'Plank', sets: 1, reps: 30, timed: true, startWeightLb: null, cue: '' },
      ],
      histories: { ben: history },
      newId: () => `id${n++}`,
      now: new Date('2026-11-29T12:00:00Z'),
    });
    expect(d.exercises).toEqual(['Bench press', 'Plank']);
    expect(d.entries['Bench press'].me[0].weightLb).toBe(45);
    expect(d.entries['Bench press'].ben[0].weightLb).toBe(95);
    expect(d.entries['Bench press'].ben).toHaveLength(2);
    expect(isOn(d, 'Plank', 'ben')).toBe(true);
    expect(isUsableGroupDraft(d, 'me', Date.parse('2026-11-29T12:05:00Z'))).toBe(true);
  });
  it('works out each person’s starting weight as of the moment it is given, not the clock on the machine', () => {
    const start = (now: Date) =>
      newGroupDraft({
        loggedBy: 'me',
        people: [{ userId: 'ben', name: 'Ben' }],
        plan: [{ name: 'Bench press', sets: 2, reps: 8, startWeightLb: 45, cue: '' }],
        histories: { ben: history },
        newId: () => 'id',
        now,
      }).entries['Bench press'].ben[0].weightLb;
    // Ben last benched 95 on 25 November. Four days on, the same weight again; once enough days have passed, the next step up.
    expect(start(new Date('2026-11-29T12:00:00Z'))).toBe(95);
    expect(start(new Date('2026-12-03T12:00:00Z'))).toBe(100);
    // Eleven days on he has had a break, so it holds.
    expect(start(new Date('2026-12-06T12:00:00Z'))).toBe(95);
    expect(startingRows(history, 'Bench press', { name: 'Bench press', sets: 2, reps: 8, startWeightLb: 45, cue: '' }, null, new Date('2026-11-29T12:00:00Z'))[0].weightLb).toBe(95);
  });
  it('a person switched off an exercise has none of its sets saved, and switching back keeps them', () => {
    const off = toggleOn(draft, 'Bench press', 'ben');
    expect(isOn(off, 'Bench press', 'ben')).toBe(false);
    expect(isOn(off, 'Push-up', 'ben')).toBe(true);
    expect(buildSessions(off, '2026-11-29T11:45:00Z').sessions.map((s) => s.userId)).toEqual(['me']);
    const back = toggleOn(off, 'Bench press', 'ben');
    expect(buildSessions(back, '2026-11-29T11:45:00Z').sessions.map((s) => s.userId)).toEqual(['me', 'ben']);
  });
});
