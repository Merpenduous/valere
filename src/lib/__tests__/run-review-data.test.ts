// Regression tests for the review findings about data coming in from outside
// the app: the cleaners for run details, planned runs and running profiles,
// plans in backup files, treadmill runs in Strong and Hevy files, and runs in
// the partner log.
import { describe, expect, it } from '@jest/globals';

import { cleanPlanCardio } from '../cardio';
import { buildBackup, ImportError, parseImport } from '../data-transfer';
import { buildSessions, groupCardioFromPlan, type GroupLogDraft } from '../group-log';
import { buildRulePlan, isValidPlan, withRuleCardio, withSchedule } from '../plan';
import { cleanPlanRun, cleanRunDetail, cleanRunnerProfile } from '../run';
import { replaceRuns } from '../run-plan';
import { planRunWeek } from '../run-program';
import { newRunnerProfile } from '../runner-setup';
import type { OnboardingAnswers, PlanRun, Profile, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

const NOW = new Date(2026, 10, 30, 9, 0); // Monday 30 November 2026
const me = { userId: 'u1', unit: 'lb' as const, now: NOW };

const okRun: PlanRun = {
  kind: 'easy',
  week: 1,
  of: 8,
  distanceMi: null,
  blocks: [
    { reps: 1, steps: [{ kind: 'warmup', seconds: 300 }] },
    { reps: 1, steps: [{ kind: 'run', seconds: 1500 }] },
    { reps: 1, steps: [{ kind: 'cooldown', seconds: 300 }] },
  ],
};

// ---------- Cleaners ----------

describe('cleanRunnerProfile: dates and step', () => {
  const base = { goal: '10k', ability: 'none', runsPerWeek: 4, surface: 'outdoor', startedOn: '2026-11-02', step: 3, stepWeek: '2026-11-23' };
  const clean = (over: Record<string, unknown>) => cleanRunnerProfile({ ...base, ...over }, NOW);

  it('never keeps a week in the future as the current week, which would stop the program moving on', () => {
    expect(clean({ stepWeek: '9999-12-27' })?.stepWeek).toBe('2026-11-30');
    expect(clean({ stepWeek: '2027-03-01' })?.stepWeek).toBe('2026-11-30');
    // A week before the program started becomes the week it started.
    expect(clean({ stepWeek: '2025-01-06' })?.stepWeek).toBe('2026-11-02');
  });

  it('moves a day in the week to that week’s Monday', () => {
    expect(clean({ startedOn: '2026-11-04', stepWeek: '2026-11-26' })).toMatchObject({ startedOn: '2026-11-02', stepWeek: '2026-11-23' });
  });

  it('keeps the start between five years ago and this week', () => {
    expect(clean({ startedOn: '0001-01-01' })).toMatchObject({ startedOn: '2021-11-29', stepWeek: '2026-11-23', step: 3 });
    expect(clean({ startedOn: '2027-01-04', stepWeek: '2027-01-04' })).toMatchObject({ startedOn: '2026-11-30', stepWeek: '2026-11-30', step: 3 });
    expect(clean({ startedOn: '2022-01-03' })?.startedOn).toBe('2022-01-03');
    // Dates that are not dates at all are still turned away.
    expect(clean({ startedOn: '2026-02-30' })).toBeNull();
    expect(clean({ stepWeek: 'soon' })).toBeNull();
  });

  it('drops a race date that is long before the start or more than 18 months off', () => {
    expect(clean({ raceDate: '9999-12-31' })?.raceDate).toBeUndefined();
    expect(clean({ raceDate: '2028-07-01' })?.raceDate).toBeUndefined();
    expect(clean({ raceDate: '2026-10-01' })?.raceDate).toBeUndefined();
    expect(clean({ raceDate: '2026-10-28' })?.raceDate).toBe('2026-10-28');
    expect(clean({ raceDate: '2028-05-30' })?.raceDate).toBe('2028-05-30');
    // A program started long ago can still have a race up to 18 months from today.
    expect(clean({ startedOn: '2024-01-01', raceDate: '2027-06-06' })?.raceDate).toBe('2027-06-06');
  });

  it('bounds the step', () => {
    expect(clean({ step: 999 })).toBeNull();
    expect(clean({ step: 209 })).toBeNull();
    expect(clean({ step: 208 })?.step).toBe(208);
    expect(clean({ step: 2.5 })).toBeNull();
    expect(clean({ step: -1 })).toBeNull();
  });

  it('keeps what the program remembers about the runner, checked field by field', () => {
    const kept = clean({ slow: true, quality: 'tempo', skippedOn: '2026-11-16', off: { from: 5, weeks: 3, minutes: 90 }, easyWeek: true, entryRung: 4, peakStep: 9, afterRace: true, prevHardDay: 6 });
    expect(kept).toMatchObject({ slow: true, quality: 'tempo', skippedOn: '2026-11-16', off: { from: 5, weeks: 3, minutes: 90 }, easyWeek: true, entryRung: 4, peakStep: 9, afterRace: true, prevHardDay: 6 });
    const junk = clean({ slow: 'yes', quality: 'max', skippedOn: '2027-06-07', off: { from: -1, weeks: 1e9 }, easyWeek: 1, entryRung: 12, peakStep: 1e6, afterRace: 'y', prevHardDay: 7 })!;
    expect(Object.keys(junk).sort()).toEqual(['ability', 'goal', 'runsPerWeek', 'startedOn', 'step', 'stepWeek', 'surface']);
  });

  it('keeps a profile it built itself exactly as it is', () => {
    const form = { goal: '10k' as const, ability: 'run_15min' as const, runsPerWeek: 3 as const, longRunDay: 5, raceDate: '2027-03-14', surface: 'outdoor' as const };
    const made = newRunnerProfile(form, NOW, { birthYear: 1966, limitations: [] });
    expect(cleanRunnerProfile(made, NOW)).toEqual(made);
    expect(cleanRunnerProfile(JSON.parse(JSON.stringify(made)), NOW)).toEqual(made);
  });
});

describe('cleanRunDetail: numbers and notes', () => {
  const clean = (over: Record<string, unknown>) => cleanRunDetail({ kind: 'easy', source: 'timer', ...over })!;

  it('keeps step counts whole, within what a guided run can have, and never more done than there are', () => {
    expect(clean({ stepsDone: 3, stepsTotal: 9 })).toMatchObject({ stepsDone: 3, stepsTotal: 9 });
    expect(clean({ stepsDone: 12, stepsTotal: 9 })).toMatchObject({ stepsDone: 9, stepsTotal: 9 });
    expect(clean({ stepsDone: 2.5, stepsTotal: 1e308 })).toEqual({ kind: 'easy', source: 'timer' });
    expect(clean({ stepsDone: -1, stepsTotal: 2881 })).toEqual({ kind: 'easy', source: 'timer' });
    expect(clean({ stepsDone: 0, stepsTotal: 2880 })).toMatchObject({ stepsDone: 0, stepsTotal: 2880 });
  });

  it('bounds planned minutes and moving time', () => {
    expect(clean({ plannedMinutes: 1e300, movingSec: Number.MAX_VALUE })).toEqual({ kind: 'easy', source: 'timer' });
    expect(clean({ plannedMinutes: 241, movingSec: 86401 })).toEqual({ kind: 'easy', source: 'timer' });
    expect(clean({ plannedMinutes: 240, movingSec: 1700.4 })).toMatchObject({ plannedMinutes: 240, movingSec: 1700 });
  });

  it('never cuts notes in the middle of a character', () => {
    const notes = clean({ notes: 'a' + '😀'.repeat(300) }).notes!;
    expect(notes.length).toBeLessThanOrEqual(500);
    expect(/[\uD800-\uDBFF]$/.test(notes)).toBe(false);
    expect(notes.endsWith('😀')).toBe(true);
    // Whole characters that fit are all kept.
    expect(clean({ notes: '😀'.repeat(250) }).notes).toBe('😀'.repeat(250));
  });
});

describe('cleanPlanRun and cleanPlanCardio', () => {
  it('turns away a run in a week past the end of its program, or with a distance nobody runs', () => {
    expect(cleanPlanRun(okRun)).toEqual(okRun);
    expect(cleanPlanRun({ ...okRun, week: 9, of: 8 })).toBeNull();
    expect(cleanPlanRun({ ...okRun, week: 8, of: 8 })).not.toBeNull();
    expect(cleanPlanRun({ ...okRun, distanceMi: 1e6 })).toBeNull();
    expect(cleanPlanRun({ ...okRun, distanceMi: 13.1 })?.distanceMi).toBe(13.1);
  });

  it('makes a planned run’s minutes agree with its steps', () => {
    const [item] = cleanPlanCardio([{ machine: 'outdoor', name: 'Easy run', minutes: 5, cue: '', run: okRun }]);
    expect(item.minutes).toBe(35);
    expect(cleanPlanCardio([{ machine: 'outdoor', name: 'Easy run', minutes: 200, cue: '', run: okRun }])[0].minutes).toBe(35);
    // Plain cardio keeps the minutes it came with.
    expect(cleanPlanCardio([{ machine: 'bike', name: 'Ride', minutes: 20, cue: '' }])[0].minutes).toBe(20);
  });
});

// ---------- S8: plans in backup files ----------

const answers: OnboardingAnswers = { goals: ['strength'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
const profileOf = (a: OnboardingAnswers): Profile => ({ id: 'u1', displayName: 'Sam', answers: a }) as Profile;
const backupText = (plan: unknown, sessions: unknown[] = []) => JSON.stringify({ kind: 'valere-backup', version: 1, exportedAt: 'x', profile: null, plan, sessions });

const session: WorkoutSession = {
  id: 's1',
  userId: 'u1',
  loggedBy: 'u1',
  planDayId: 'day-0',
  title: 'Full body',
  startedAt: '2026-11-23T13:30:00.000Z',
  finishedAt: '2026-11-23T14:10:00.000Z',
  sets: [{ exercise: 'Bench press', setIndex: 0, weightLb: 95, reps: 8, effort: 'right' }],
  cardio: [],
};

describe('S8: the plan in a backup file', () => {
  it('restores the plans the app itself makes exactly as they were', () => {
    const lifter = withSchedule(answers);
    const starter = buildRulePlan(lifter, NOW);
    const withFinisher = withRuleCardio(buildRulePlan(withSchedule({ ...answers, goals: ['health'] }), NOW), { ...answers, goals: ['health'] });
    const running: OnboardingAnswers = { ...lifter, runner: newRunnerProfile({ goal: '10k', ability: 'run_30min', runsPerWeek: 4, longRunDay: 5, surface: 'outdoor' }, NOW, lifter) };
    const withRunsOn = replaceRuns(buildRulePlan(running, NOW), running, NOW, []).plan;
    const ai: WeeklyPlan = { ...starter, source: 'ai', rationale: 'Three days to start.', days: starter.days.map((d) => ({ ...d, exercises: d.exercises.map((e) => ({ ...e, timed: e.name.includes('Plank') })) })) };
    for (const plan of [starter, withFinisher, withRunsOn, ai]) {
      expect(isValidPlan(plan)).toBe(true);
      const text = JSON.stringify(buildBackup({ profile: profileOf(running), plan, sessions: [session] }, NOW));
      const r = parseImport(text, me);
      expect(r.plan).toEqual(JSON.parse(JSON.stringify(plan)));
      expect(r.planSkipped).toBe(false);
      expect(r.sessions).toHaveLength(1);
    }
  });

  it('rebuilds the plan field by field, within bounds', () => {
    const good = buildRulePlan(withSchedule(answers), NOW);
    const day = good.days[0];
    const hostile = {
      ...good,
      evil: { a: 1 },
      rationale: 'r'.repeat(1_000_000),
      days: [
        { ...day, extra: 'x', exercises: [...day.exercises.map((e) => ({ ...e, junk: 1 })), { name: 'x'.repeat(1000), sets: 1e9, reps: -1 }, 'nope', null] },
        ...Array(300).fill({ ...day, dayOfWeek: 99 }),
        { ...day, dayOfWeek: day.dayOfWeek, title: 'A second plan for the same day' },
        null,
        'str',
        { cardio: 'x' },
      ],
    };
    const r = parseImport(backupText(hostile, [session]), me);
    expect(r.planSkipped).toBe(false);
    expect(isValidPlan(r.plan)).toBe(true);
    expect(Object.keys(r.plan!).sort()).toEqual(['days', 'rationale', 'source', 'startedOn', 'weekStart']);
    expect(r.plan!.rationale.length).toBeLessThanOrEqual(4000);
    expect(r.plan!.days).toEqual([day]);
    expect(JSON.stringify(r.plan).length).toBeLessThan(20_000);
  });

  it('leaves the plan out, keeps the workouts and says so when the plan cannot be trusted', () => {
    const broken: unknown[] = [
      // Every day is on a weekday that does not exist.
      { weekStart: '2026-11-30', rationale: '', source: 'rules', days: Array(304).fill({ id: 'd', title: 't', dayOfWeek: 99, exercises: [{ name: 'Squat', sets: 3, reps: 8, startWeightLb: 45, cue: '' }] }) },
      // The only day has nothing left once its cardio is checked: a 150 minute ride is more than plain cardio may be.
      { weekStart: '2026-11-30', rationale: '', source: 'rules', days: [{ id: 'a', title: 'Long ride', dayOfWeek: 5, exercises: [], cardio: [{ machine: 'bike', name: 'Long ride', minutes: 150, cue: 'easy' }] }] },
      { weekStart: 'soon', rationale: '', source: 'rules', days: [{ id: 'a', title: 'Day', dayOfWeek: 1, exercises: [{ name: 'Squat', sets: 3, reps: 8, startWeightLb: 45, cue: '' }] }] },
      { weekStart: '2026-11-30', rationale: 5, days: [{ id: 'a', title: 'Day', dayOfWeek: 1, exercises: [{ name: 'Squat', sets: 0, reps: 8 }] }] },
    ];
    for (const plan of broken) {
      const r = parseImport(backupText(plan, [session]), me);
      expect(r.plan).toBeNull();
      expect(r.planSkipped).toBe(true);
      expect(r.sessions).toHaveLength(1);
    }
    // No plan in the file at all is not a plan left out.
    expect(parseImport(backupText(null, [session]), me)).toMatchObject({ plan: null, planSkipped: false });
  });

  it('drops a day that has nothing left on it and keeps the rest of the plan', () => {
    const good = buildRulePlan(withSchedule(answers), NOW);
    const free = [0, 1, 2, 3, 4, 5, 6].find((d) => !good.days.some((x) => x.dayOfWeek === d))!;
    const plan = { ...good, days: [...good.days, { id: 'ride', title: 'Long ride', dayOfWeek: free, exercises: [], cardio: [{ machine: 'bike', name: 'Long ride', minutes: 150, cue: '' }] }] };
    const r = parseImport(backupText(plan), me);
    expect(r.plan!.days).toEqual(good.days);
    expect(isValidPlan(r.plan)).toBe(true);
  });

  it('says the file cannot be read when a workout’s cardio is not a list', () => {
    const text = backupText(null, [{ startedAt: '2026-11-24T10:00:00Z', sets: [], cardio: { a: 1 } }]);
    expect(() => parseImport(text, me)).toThrow(ImportError);
  });

  it('never restores a running program frozen in a future week', () => {
    const runner = { goal: '10k', ability: 'none', runsPerWeek: 4, surface: 'outdoor', startedOn: '2026-11-02', step: 3, stepWeek: '9999-12-27', raceDate: '9999-12-31' };
    const text = JSON.stringify({ kind: 'valere-backup', version: 1, exportedAt: 'x', profile: { answers: { runner } }, plan: null, sessions: [] });
    const restored = parseImport(text, me).runner as RunnerProfile;
    expect(restored.stepWeek).toBe('2026-11-30');
    expect(restored.raceDate).toBeUndefined();
    expect(() => planRunWeek(restored, null, NOW)).not.toThrow();
  });
});

// ---------- Strong and Hevy ----------

describe('treadmill runs in Strong and Hevy files', () => {
  const free = { kind: 'free', source: 'manual' };

  it('marks a treadmill run as a run on the treadmill, and leaves treadmill walks and plain treadmill rows alone', () => {
    const head = '"Date","Workout Name","Duration","Exercise Name","Set Order","Weight","Reps","Distance","Seconds","Notes","Workout Notes","RPE"';
    const row = (name: string) => `"2026-11-01 08:00:00","Cardio","30m","${name}","1","0","0","2","1200","","",""`;
    const names = ['Running (Treadmill)', 'Treadmill Run', 'Treadmill', 'Treadmill Walk', 'Running'];
    const cardio = parseImport([head, ...names.map(row)].join('\n'), me).sessions[0].cardio!;
    expect(cardio.map((c) => [c.machine, c.run ?? null])).toEqual([
      ['treadmill', free],
      ['treadmill', free],
      ['treadmill', null],
      ['treadmill', null],
      ['outdoor', free],
    ]);
  });

  it('does the same for Hevy', () => {
    const head = 'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe';
    const row = (name: string) => `Cardio,"29 Nov 2026, 07:30","29 Nov 2026, 08:20",,${name},,,0,normal,,,5,1800,`;
    const [s] = parseImport([head, row('Treadmill Run'), row('Treadmill')].join('\n'), me).sessions;
    expect(s.cardio!.map((c) => [c.machine, c.run ?? null])).toEqual([
      ['treadmill', free],
      ['treadmill', null],
    ]);
  });
});

// ---------- S7: runs in the partner log ----------

describe('S7: logging with partners never tags anyone with the owner’s run', () => {
  const people = [
    { userId: 'me', name: 'You' },
    { userId: 'ben', name: 'Ben' },
  ];
  const planned = { machine: 'outdoor' as const, name: 'Long run', minutes: 55, cue: '', run: { ...okRun, kind: 'long' as const } };

  it('fills in a planned run as plain cardio for everyone, the owner included', () => {
    const forms = groupCardioFromPlan(planned, people);
    expect(Object.keys(forms)).toEqual(['me', 'ben']);
    for (const form of Object.values(forms)) {
      expect(form).toEqual({ machine: 'outdoor', time: '55', values: {} });
      expect('run' in form).toBe(false);
    }
  });

  it('saves plain cardio even from a draft whose cardio carries run details', () => {
    const run = { kind: 'long' as const, source: 'manual' as const, plannedMinutes: 55 };
    const draft: GroupLogDraft = {
      v: 1,
      loggedBy: 'me',
      startedAt: '2026-11-29T11:00:00Z',
      people,
      exercises: [],
      current: 0,
      entries: {},
      cardio: { me: { machine: 'outdoor', time: '55', values: {}, run }, ben: { machine: 'treadmill', time: '30', values: {}, run } },
      sessionIds: { me: 's-me', ben: 's-ben' },
      savedAt: '2026-11-29T11:30:00Z',
    };
    const { sessions, errors } = buildSessions(draft, '2026-11-29T12:00:00Z');
    expect(errors).toEqual([]);
    expect(sessions.map((s) => s.userId)).toEqual(['me', 'ben']);
    for (const s of sessions) {
      expect(s.cardio).toHaveLength(1);
      expect(s.cardio![0].run).toBeUndefined();
    }
  });
});
