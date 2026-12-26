import { describe, expect, it } from '@jest/globals';

import {
  cardioBests,
  cardioThisWeek,
  cardioTitle,
  cleanEntry,
  cleanPlanCardio,
  entrySummary,
  formatDuration,
  formFromPlan,
  fromForm,
  lastCardioOn,
  machineSpec,
  parseDuration,
  sessionSummary,
  toForm,
  weeklyCardioMinutes,
} from '../cardio';
import { buildRulePlan, isValidPlan, ruleCardio, withRuleCardio } from '../plan';
import { computeStats } from '../progress';
import { buildRunWeek, plannedMinutes } from '../run-program';
import type { CardioEntry, CardioMachine, OnboardingAnswers, PlanRun, RunDetail, RunnerProfile, WorkoutSession } from '../types';

function session(startedAt: string, cardio: CardioEntry[], sets: WorkoutSession['sets'] = []): WorkoutSession {
  return { id: startedAt, userId: 'u', loggedBy: 'u', planDayId: null, title: 'Treadmill', startedAt, finishedAt: startedAt, sets, cardio };
}

const treadmill: CardioEntry = { machine: 'treadmill', durationSec: 1800, distance: 2.1, inclinePct: 6, avgHeartRate: 142 };

describe('time', () => {
  it('reads minutes, minutes:seconds and hours', () => {
    expect(parseDuration('30')).toBe(1800);
    expect(parseDuration('32:15')).toBe(1935);
    expect(parseDuration('22.5')).toBe(1350);
    expect(parseDuration('1:05:00')).toBe(3900);
    expect(parseDuration('0:45')).toBe(45);
  });

  it('rejects things that are not a time', () => {
    for (const bad of ['', 'abc', '5:75', '1:2:3:4', ':30']) expect(parseDuration(bad)).toBeNull();
  });

  it('round-trips through the form', () => {
    expect(formatDuration(1935)).toBe('32:15');
    expect(formatDuration(1800)).toBe('30');
    expect(parseDuration(formatDuration(1935))).toBe(1935);
  });
});

describe('machines', () => {
  it('tracks incline, distance and heart rate on a treadmill', () => {
    const keys = machineSpec('treadmill').fields.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['inclinePct', 'distance', 'avgHeartRate']));
  });

  it('gives each machine the numbers its console shows', () => {
    expect(machineSpec('rower').fields.map((f) => f.key)).toContain('strokeRate');
    expect(machineSpec('rower').distanceUnit).toBe('m');
    expect(machineSpec('stairs').fields.map((f) => f.key)).toContain('floors');
    expect(machineSpec('bike').fields.map((f) => f.key)).not.toContain('inclinePct');
  });

  it('falls back to other cardio for an unknown machine', () => {
    expect(machineSpec('trampoline').id).toBe('other');
  });
});

describe('fromForm', () => {
  it('builds a treadmill entry from typed values', () => {
    const res = fromForm({ machine: 'treadmill', time: '30', values: { inclinePct: '6', distance: '2.1', avgHeartRate: '142', speedMph: '' } });
    expect(res).toEqual({ entry: treadmill });
  });

  it('needs a time', () => {
    expect(fromForm({ machine: 'treadmill', time: '', values: {} })).toHaveProperty('error');
    expect(fromForm({ machine: 'treadmill', time: '0', values: {} })).toHaveProperty('error');
  });

  it('rejects numbers out of range or not whole', () => {
    expect(fromForm({ machine: 'treadmill', time: '30', values: { avgHeartRate: '400' } })).toHaveProperty('error');
    expect(fromForm({ machine: 'treadmill', time: '30', values: { avgHeartRate: '141.5' } })).toHaveProperty('error');
    expect(fromForm({ machine: 'treadmill', time: '30', values: { inclinePct: '90' } })).toHaveProperty('error');
  });

  it('ignores numbers that do not belong to the machine', () => {
    const res = fromForm({ machine: 'bike', time: '20', values: { inclinePct: '6', level: '8' } });
    expect(res).toEqual({ entry: { machine: 'bike', durationSec: 1200, level: 8 } });
  });

  it('round-trips an entry through the edit form', () => {
    expect(fromForm(toForm(treadmill))).toEqual({ entry: treadmill });
  });
});

describe('cleanEntry', () => {
  it('drops nulls, stray fields and bad numbers', () => {
    const dirty = { ...treadmill, strokeRate: 30, calories: null, speedMph: NaN } as CardioEntry;
    expect(cleanEntry(dirty)).toEqual(treadmill);
  });
});

describe('run details on an entry', () => {
  const run: RunDetail = {
    kind: 'long',
    source: 'gps',
    effort: 'right',
    notes: 'Felt strong on the hill.',
    plannedMinutes: 40,
    stepsDone: 3,
    stepsTotal: 3,
    movingSec: 2280,
    splits: [
      { mi: 1, sec: 620 },
      { mi: 2, sec: 610 },
    ],
  };
  const logged: CardioEntry = { machine: 'outdoor', durationSec: 2400, distance: 3.8, run };

  it('keeps a run outside and on a treadmill, and strips it from every other machine', () => {
    expect(cleanEntry(logged)).toEqual(logged);
    expect(cleanEntry({ ...logged, machine: 'treadmill' })).toEqual({ ...logged, machine: 'treadmill' });
    for (const machine of ['bike', 'elliptical', 'rower', 'stairs', 'other'] as CardioMachine[]) {
      expect(cleanEntry({ machine, durationSec: 600, run })).toEqual({ machine, durationSec: 600 });
    }
    // An unknown machine is saved as other cardio, so it is not a run either.
    expect(cleanEntry({ machine: 'jetpack' as CardioMachine, durationSec: 600, run })).toEqual({ machine: 'other', durationSec: 600 });
  });

  it('leaves no run key at all when there is no run', () => {
    for (const none of [undefined, null]) {
      expect(Object.keys(cleanEntry({ machine: 'outdoor', durationSec: 600, run: none }))).toEqual(['machine', 'durationSec']);
    }
  });

  it('needs a known kind and source', () => {
    const bad = [{ kind: 'sprint', source: 'gps' }, { kind: 'easy', source: 'watch' }, { kind: 'easy' }, { source: 'gps' }, 'easy', 7, [], true];
    for (const raw of bad) {
      expect(cleanEntry({ machine: 'outdoor', durationSec: 600, run: raw as unknown as RunDetail })).toEqual({ machine: 'outdoor', durationSec: 600 });
    }
    expect(cleanEntry({ machine: 'outdoor', durationSec: 600, run: { kind: 'free', source: 'manual' } }).run).toEqual({ kind: 'free', source: 'manual' });
  });

  it('rebuilds hostile run details from the fields it knows and drops the rest', () => {
    const hostile = {
      kind: 'easy',
      source: 'timer',
      effort: 'brutal',
      notes: `  ${'x'.repeat(600)}  `,
      plannedMinutes: -5,
      stepsDone: Infinity,
      stepsTotal: '8',
      movingSec: NaN,
      splits: [
        { mi: 1, sec: 600, lat: 36.9, lng: -86.4 },
        { mi: 0, sec: 600 },
        { mi: 2, sec: -1 },
        { mi: '3', sec: 600 },
        null,
        ...Array.from({ length: 40 }, (_, i) => ({ mi: i + 2, sec: 600 })),
      ],
      route: [[36.9, -86.4]],
      __proto__: { admin: true },
      userId: 'someone-else',
    } as unknown as RunDetail;
    const out = cleanEntry({ machine: 'treadmill', durationSec: 1800, run: hostile }).run!;
    expect(Object.keys(out).sort()).toEqual(['kind', 'notes', 'source', 'splits']);
    expect(out.notes).toHaveLength(500);
    expect(out.splits).toHaveLength(30);
    expect(out.splits![0]).toEqual({ mi: 1, sec: 600 });
    expect(JSON.stringify(out)).not.toMatch(/lat|route|admin|someone-else|null/);
  });

  it('drops empty notes and empty splits instead of saving blanks', () => {
    const out = cleanEntry({ machine: 'outdoor', durationSec: 600, run: { kind: 'easy', source: 'manual', effort: null, notes: '   ', splits: [] } }).run;
    expect(out).toEqual({ kind: 'easy', source: 'manual' });
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  it('survives the edit form untouched, so fixing a typo does not erase the run', () => {
    const form = toForm(logged);
    expect(form.run).toBe(run);
    expect(fromForm(form)).toEqual({ entry: logged });
    expect(fromForm({ ...form, time: '41', values: { ...form.values, distance: '3.9' } })).toEqual({
      entry: { machine: 'outdoor', durationSec: 2460, distance: 3.9, run },
    });
  });

  it('stops being a run when the form is switched to another machine', () => {
    expect(fromForm({ ...toForm(logged), machine: 'bike' })).toEqual({ entry: { machine: 'bike', durationSec: 2400, distance: 3.8 } });
    expect(toForm({ machine: 'bike', durationSec: 600, run })).not.toHaveProperty('run');
  });

  it('adds no run key to a form for plain cardio', () => {
    expect(toForm(treadmill)).not.toHaveProperty('run');
    expect(fromForm(toForm(treadmill))).toEqual({ entry: treadmill });
  });
});

describe('summaries', () => {
  it('describes an entry in one line', () => {
    expect(entrySummary(treadmill)).toBe('Treadmill · 30 min · 2.1 mi · 6% incline · 142 bpm');
    expect(entrySummary({ machine: 'rower', durationSec: 600, distance: 2000, strokeRate: 24 }, false)).toBe('10 min · 2000 m · 24 spm');
  });

  it('describes a workout with sets, cardio or both', () => {
    const set = { exercise: 'Squat', setIndex: 0, weightLb: 50, reps: 10 };
    expect(sessionSummary(session('2026-11-23T10:00:00', [treadmill]))).toBe('Treadmill 30 min');
    expect(sessionSummary(session('2026-11-23T10:00:00', [treadmill], [set, set]))).toBe('2 sets · Treadmill 30 min');
    expect(sessionSummary({ ...session('2026-11-23T10:00:00', []), cardio: undefined, sets: [set] })).toBe('1 sets');
  });

  it('titles a cardio-only workout by its machine', () => {
    expect(cardioTitle([treadmill])).toBe('Treadmill');
    expect(cardioTitle([treadmill, { machine: 'bike', durationSec: 600 }])).toBe('Cardio');
  });
});

describe('progress', () => {
  const sessions = [
    session('2026-11-16T10:00:00', [{ machine: 'treadmill', durationSec: 1200, distance: 1.2 }]),
    session('2026-11-23T10:00:00', [treadmill]),
    session('2026-11-25T10:00:00', [
      { machine: 'treadmill', durationSec: 900, distance: 1 },
      { machine: 'rower', durationSec: 600, distance: 1609.344 },
    ]),
  ];
  const now = new Date('2026-11-27T12:00:00');

  it('adds up cardio minutes per week', () => {
    expect(weeklyCardioMinutes(sessions)).toEqual([
      { weekStart: '2026-11-16', value: 20 },
      { weekStart: '2026-11-23', value: 55 },
    ]);
  });

  it('totals this week, counting rower meters as miles', () => {
    expect(cardioThisWeek(sessions, now)).toEqual({ minutes: 55, miles: 4.1, sessions: 2 });
  });

  it('finds the longest and farthest on each machine', () => {
    const bests = cardioBests(sessions);
    expect(bests.find((b) => b.machine === 'treadmill')).toMatchObject({ longestSec: 1800, farthest: 2.1 });
    expect(bests.find((b) => b.machine === 'rower')).toMatchObject({ longestSec: 600 });
  });

  it('remembers the last entry on a machine', () => {
    expect(lastCardioOn(sessions, 'treadmill')).toMatchObject({ durationSec: 900 });
    expect(lastCardioOn(sessions, 'bike')).toBeNull();
  });

  it('counts a cardio-only workout as a workout and toward the weeks trained', () => {
    const stats = computeStats(sessions, now);
    expect(stats.workouts).toBe(3);
    expect(stats.recent).toMatchObject({ trained: 2, of: 2 });
    expect(stats.records).toEqual([]);
  });
});

describe('cardio in plans', () => {
  const base: OnboardingAnswers = { goals: ['strength'], experience: 'new', daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };

  it('leaves strength-only plans alone', () => {
    expect(ruleCardio(base)).toBeNull();
    const plan = buildRulePlan(base);
    expect(withRuleCardio(plan, base)).toBe(plan);
  });

  it('adds a treadmill incline walk for fat loss or health in a gym', () => {
    const answers = { ...base, goals: ['fat_loss' as const] };
    const plan = withRuleCardio(buildRulePlan(answers), answers);
    for (const d of plan.days) {
      expect(d.cardio).toEqual([expect.objectContaining({ machine: 'treadmill', minutes: 12, inclinePct: 6 })]);
      expect(d.exercises).toHaveLength(5);
    }
    expect(plan.rationale).toMatch(/12 minutes of incline walk/);
    expect(isValidPlan(plan)).toBe(true);
  });

  it('picks a bike for sore knees and a walk outside without a gym', () => {
    expect(ruleCardio({ ...base, goals: ['health'], limitations: ['knees'] })?.machine).toBe('bike');
    expect(ruleCardio({ ...base, goals: ['health'], equipment: 'dumbbells' })?.machine).toBe('outdoor');
  });

  it('makes room in a 30 minute session', () => {
    const answers = { ...base, goals: ['health' as const], minutes: 30 as const };
    const plan = withRuleCardio(buildRulePlan(answers), answers);
    expect(plan.days[0].exercises).toHaveLength(3);
    expect(plan.days[0].cardio?.[0].minutes).toBe(10);
  });

  it('accepts a cardio-only day but not an empty one', () => {
    const cardio = [{ machine: 'treadmill' as const, name: 'Incline walk', minutes: 30, cue: '' }];
    const day = { id: 'day-0', dayOfWeek: 0, title: 'Cardio', exercises: [] };
    expect(isValidPlan({ rationale: '', days: [{ ...day, cardio }] })).toBe(true);
    expect(isValidPlan({ rationale: '', days: [{ ...day, cardio: [] }] })).toBe(false);
    expect(isValidPlan({ rationale: '', days: [day] })).toBe(false);
  });

  it('cleans cardio that came back from the AI coach', () => {
    const cleaned = cleanPlanCardio([
      { machine: 'treadmill', name: ' Incline walk ', minutes: 12.4, inclinePct: 5, cue: 'Easy pace.' },
      { machine: 'jetpack', name: 'Fly', minutes: 10, cue: '' },
      { machine: 'bike', name: '', minutes: 0, cue: '' },
      { machine: 'rower', minutes: 8 },
    ]);
    expect(cleaned).toEqual([
      { machine: 'treadmill', name: 'Incline walk', minutes: 12, inclinePct: 5, cue: 'Easy pace.' },
      { machine: 'rower', name: 'Rower', minutes: 8, inclinePct: null, cue: '' },
    ]);
    expect(cleanPlanCardio(undefined)).toEqual([]);
  });

  const easyRun: PlanRun = {
    kind: 'easy',
    blocks: [
      { reps: 1, steps: [{ kind: 'warmup', seconds: 300 }] },
      { reps: 1, steps: [{ kind: 'run', seconds: 1200 }] },
      { reps: 1, steps: [{ kind: 'cooldown', seconds: 300 }] },
    ],
    distanceMi: null,
    week: 3,
    of: 12,
  };
  const runItem = (run: unknown, extra: Record<string, unknown> = {}) => ({ machine: 'outdoor', name: 'Easy run', minutes: 30, cue: '', run, ...extra });

  it('keeps a planned run outside and on a treadmill only', () => {
    expect(cleanPlanCardio([runItem(easyRun)])).toEqual([{ machine: 'outdoor', name: 'Easy run', minutes: 30, inclinePct: null, cue: '', run: easyRun }]);
    expect(cleanPlanCardio([runItem(easyRun, { machine: 'treadmill' })])[0].run).toEqual(easyRun);
    expect(cleanPlanCardio([runItem(easyRun, { machine: 'bike' })])[0]).not.toHaveProperty('run');
    expect(cleanPlanCardio([runItem(null)])[0]).not.toHaveProperty('run');
  });

  it('rebuilds a planned run from the fields it knows', () => {
    const noisy = {
      ...easyRun,
      distanceMi: -3,
      runIndex: 2,
      pace: 'fast',
      blocks: easyRun.blocks.map((b) => ({ ...b, note: 'x', steps: b.steps.map((st) => ({ ...st, seconds: st.seconds + 0.4, mph: 9 })) })),
    };
    expect(cleanPlanCardio([runItem(noisy)])[0].run).toEqual(easyRun);
    expect(cleanPlanCardio([runItem({ ...easyRun, kind: 'race', distanceMi: 3.1 })])[0].run).toMatchObject({ kind: 'race', distanceMi: 3.1 });
  });

  it('drops a planned run that is wrong anywhere, keeping the cardio itself', () => {
    const block = (reps: unknown, steps: unknown) => ({ ...easyRun, blocks: [{ reps, steps }] });
    const step = { kind: 'run', seconds: 600 };
    const bad: unknown[] = [
      'easy',
      { ...easyRun, kind: 'free' },
      { ...easyRun, kind: 'sprint' },
      { ...easyRun, blocks: [] },
      { ...easyRun, blocks: 'none' },
      { ...easyRun, blocks: Array.from({ length: 13 }, () => easyRun.blocks[0]) },
      { ...easyRun, week: 0 },
      { ...easyRun, of: 2.5 },
      { ...easyRun, week: '3' },
      block(0, [step]),
      block(31, [step]),
      block(1.5, [step]),
      block(1, []),
      block(1, Array.from({ length: 9 }, () => step)),
      block(1, [{ kind: 'skip', seconds: 600 }]),
      block(1, [{ kind: 'run', seconds: 0 }]),
      block(1, [{ kind: 'run', seconds: 4 * 3600 + 1 }]),
      block(1, [{ kind: 'run', seconds: NaN }]),
      // Each step is allowed, but the whole run adds up to more than four hours.
      block(30, [step]),
    ];
    for (const run of bad) {
      expect(cleanPlanCardio([runItem(run)])).toEqual([{ machine: 'outdoor', name: 'Easy run', minutes: 30, inclinePct: null, cue: '' }]);
    }
  });

  it('does not cut off a long run or race day, but still caps plain cardio at two hours', () => {
    const runner: RunnerProfile = {
      goal: 'half',
      ability: 'run_60min',
      runsPerWeek: 4,
      surface: 'outdoor',
      startedOn: '2026-01-05',
      step: 0,
      stepWeek: '2026-01-05',
    };
    let longest = 0;
    for (let step = 0; step < 24; step++) {
      const today = new Date(2026, 0, 5 + 7 * step);
      const runs = buildRunWeek({ ...runner, step, stepWeek: '2026-01-05' }, null, today);
      const items = runs.map((run) => ({ machine: 'outdoor', name: 'Run', minutes: plannedMinutes(run), cue: '', run }));
      // One a day in the app; cleaned one at a time here because a day holds at most three items.
      for (const item of items) {
        expect(cleanPlanCardio([item])).toEqual([{ ...item, inclinePct: null }]);
        longest = Math.max(longest, item.minutes);
      }
    }
    // The half marathon plan really does go past the two hours plain cardio is held to.
    expect(longest).toBeGreaterThan(120);
    expect(cleanPlanCardio([{ machine: 'outdoor', name: 'Long walk', minutes: 130, cue: '' }])).toEqual([]);
    expect(cleanPlanCardio([runItem({ ...easyRun, kind: 'bogus' }, { minutes: 130 })])).toEqual([]);
    expect(cleanPlanCardio([runItem(easyRun, { minutes: 241 })])).toEqual([]);
    expect(cleanPlanCardio([runItem(easyRun, { minutes: 240 })])).toHaveLength(1);
  });

  it('logs a planned run as that kind of run, typed in by hand', () => {
    expect(formFromPlan({ machine: 'outdoor', name: 'Easy run', minutes: 30, cue: '', run: easyRun })).toEqual({
      machine: 'outdoor',
      time: '30',
      values: {},
      // The running in it (20 of the 30 minutes; the rest is the walk at each end) is saved too, for adding up a week's running.
      run: { kind: 'easy', source: 'manual', plannedMinutes: 30, plannedRunMinutes: 20 },
    });
    expect(formFromPlan({ machine: 'bike', name: 'Ride', minutes: 30, cue: '', run: easyRun })).not.toHaveProperty('run');
    expect(formFromPlan({ machine: 'outdoor', name: 'Walk', minutes: 30, cue: '' })).not.toHaveProperty('run');
  });

  it('prefills the logger from the plan', () => {
    expect(formFromPlan({ machine: 'treadmill', name: 'Incline walk', minutes: 12, inclinePct: 6, cue: '' })).toEqual({
      machine: 'treadmill',
      time: '12',
      values: { inclinePct: '6' },
    });
    expect(formFromPlan({ machine: 'bike', name: 'Ride', minutes: 15, inclinePct: 6, cue: '' }).values).toEqual({});
  });
});
