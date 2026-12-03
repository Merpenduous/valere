import { describe, expect, it, jest } from '@jest/globals';

import { applySchedule, buildRulePlan, isValidPlan, withSchedule } from '../plan';
import {
  aiRunConstraints,
  aiRunWeek,
  answersForCoach,
  checkAiRunPlacement,
  coachRunnerPlan,
  readAiRunPlan,
  type AiPlacementProblem,
  type AiRunConstraints,
} from '../run-ai';
import { placementNote, planPlacement, replaceRuns, runsOf, runsReplaceCardio, runWeekNote } from '../run-plan';
import { planRunWeek, plannedMinutes, type RunWeek } from '../run-program';
import type { OnboardingAnswers, PlanExercise, RunGoal, RunKind, RunnerProfile, WeeklyPlan } from '../types';

jest.mock('../local-storage', () => ({}));
jest.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: {} }) }));
jest.mock('../firebase', () => ({ firebase: null, backendConfigured: false }));

// Monday 16 November 2026.
const TODAY = new Date(2026, 10, 16, 9, 0);
const WEEK = '2026-11-16';

const lifter: OnboardingAnswers = { goals: ['health'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
/** A 10K runner whose week is: 0 easy, 1 tempo, 2 long, 3 easy. Lifts are Monday, Wednesday, Friday; the long run is picked for Saturday. */
const racer: RunnerProfile = { goal: '10k', ability: 'run_30min', runsPerWeek: 4, surface: 'treadmill', startedOn: '2026-10-05', step: 5, stepWeek: WEEK, longRunDay: 5 };
const answers: OnboardingAnswers = withSchedule({ ...lifter, runner: racer });
const week = planRunWeek(racer, answers, TODAY);

const LEGS: PlanExercise[] = [
  { name: 'Coach squat', sets: 3, reps: 8, startWeightLb: 25, cue: 'Coach cue.' },
  { name: 'Coach row', sets: 3, reps: 10, startWeightLb: 30, cue: 'Coach cue.' },
];
const UPPER: PlanExercise[] = [
  { name: 'Coach bench press', sets: 3, reps: 8, startWeightLb: 25, cue: 'Coach cue.' },
  { name: 'Coach row', sets: 3, reps: 10, startWeightLb: 30, cue: 'Coach cue.' },
];

type Mark = { runIndex: unknown; [key: string]: unknown };
const mark = (runIndex: unknown, more: Record<string, unknown> = {}): Mark => ({
  machine: 'outdoor',
  name: 'Coach run name',
  minutes: 7,
  inclinePct: null,
  cue: 'Coach run cue.',
  runIndex,
  ...more,
});

/**
 * A plan as the plan service sends it back. `liftDays` are the days with
 * lifts; `runs` maps a day to the cardio the coach put there.
 */
function coach(liftDays: number[], runs: Record<number, unknown[]>, exercises: (day: number) => PlanExercise[] = () => LEGS) {
  const days = [...new Set([...liftDays, ...Object.keys(runs).map(Number)])].sort((a, b) => a - b);
  return {
    weekStart: WEEK,
    source: 'ai',
    rationale: 'Coach rationale.',
    days: days.map((d) => ({
      id: `day-${d}`,
      dayOfWeek: d,
      title: liftDays.includes(d) ? `Coach day ${d}` : 'Coach run day',
      exercises: liftDays.includes(d) ? exercises(d) : [],
      cardio: runs[d] ?? [],
    })),
  };
}

/** Easy run Tuesday, an easy run with Wednesday's lifts, tempo Thursday, long run Saturday, Sunday off. */
const GOOD: Record<number, unknown[]> = { 1: [mark(0)], 2: [mark(3)], 3: [mark(1)], 5: [mark(2)] };

/** What the rules make of the coach's lifts: the plan every bad placing must come out as. */
function ruled(raw: unknown, a: OnboardingAnswers = answers): WeeklyPlan {
  const r = raw as ReturnType<typeof coach>;
  // Cardio that is not one of the week's runs is left off a runner's plan: `replaceRuns` takes it away.
  const other = (list: unknown[]) =>
    (list as Mark[]).filter((c) => c.runIndex == null && !c.run).map(({ runIndex: _mark, extra: _extra, ...c }) => c);
  const lifts = {
    ...r,
    weekStart: WEEK,
    days: r.days.map((d) => ({ ...d, cardio: other(d.cardio) })).filter((d) => d.exercises.length > 0 || d.cardio.length > 0),
  } as unknown as WeeklyPlan;
  return runsReplaceCardio(replaceRuns(applySchedule(lifts, a), a, TODAY, []).plan);
}

const build = (raw: unknown, a: OnboardingAnswers = answers, w: Pick<RunWeek, 'runs' | 'limits'> = week) => coachRunnerPlan(raw, a, w, TODAY, WEEK)!;
const runDayOf = (plan: WeeklyPlan, kind: RunKind) => plan.days.filter((d) => (d.cardio ?? []).some((c) => c.run?.kind === kind)).map((d) => d.dayOfWeek);

describe('what the coach is told about the runs', () => {
  it('this fixture is the week the tests assume', () => {
    expect(week.runs.map((r) => r.kind)).toEqual(['easy', 'tempo', 'long', 'easy']);
    expect(aiRunConstraints(answers, week)).toMatchObject({ liftDays: [0, 2, 4], fixedLiftDays: false });
  });

  it('sends each run as its index, kind, minutes, label and whether it is hard, with the limits and nothing else', () => {
    const sent = aiRunWeek(week.runs, aiRunConstraints(answers, week))!;
    expect(sent).toEqual({
      runs: [
        { index: 0, kind: 'easy', minutes: 30, label: 'Easy run 20 min', hard: false },
        { index: 1, kind: 'tempo', minutes: 30, label: 'Tempo run 20 min, 10 min steady', hard: true },
        { index: 2, kind: 'long', minutes: 58, label: 'Long run 48 min', hard: true },
        { index: 3, kind: 'easy', minutes: 30, label: 'Easy run 20 min', hard: false },
      ],
      blackoutDays: [],
      longRunDay: 5,
      raceDay: null,
      runDays: [],
      prevHardDay: null,
      latestLongRunDay: null,
      keepFreeDays: [],
    });
    expect(JSON.stringify(sent)).not.toMatch(/blocks|steps|seconds|liftDays|surface|startedOn|ability/);
  });

  it('passes on blackouts, run days, last week’s hard day and race week limits', () => {
    const a = withSchedule({ ...lifter, blackoutDays: [6, 3, 3], runner: { ...racer, runDays: [5, 1, 9, 1.5], prevHardDay: 6 } });
    const limits = aiRunConstraints(a, { runs: week.runs, limits: { latestLong: 3, keepFree: [6] } });
    expect(limits).toMatchObject({ blackoutDays: [3, 6], runDays: [1, 5], prevHardDay: 6, latestLongRunDay: 3, keepFreeDays: [6], fixedLiftDays: true });
    // Race day only counts in the week that has the race.
    const dated = { ...racer, raceDate: '2026-11-22' };
    expect(aiRunConstraints({ ...answers, runner: dated }, week).raceDay).toBeNull();
    const raceWeek = planRunWeek(dated, answers, TODAY);
    expect(raceWeek.runs.some((r) => r.kind === 'race')).toBe(true);
    expect(aiRunConstraints({ ...answers, runner: dated }, raceWeek).raceDay).toBe(6);
  });

  it('never sends anything the server would turn away, for any goal or week of the program', () => {
    const goals: RunGoal[] = ['first_5k', '5k', '10k', 'half'];
    let seen = 0;
    for (const goal of goals) {
      for (let step = 0; step < 30; step++) {
        for (const raceDate of [null, '2026-11-21']) {
          const runner: RunnerProfile = { ...racer, goal, ability: goal === 'first_5k' ? 'none' : 'run_30min', step, raceDate };
          const w = planRunWeek(runner, answers, TODAY);
          const sent = aiRunWeek(w.runs, aiRunConstraints({ ...answers, runner }, w));
          if (!sent) continue;
          seen++;
          expect(sent.runs.length).toBeLessThanOrEqual(7);
          sent.runs.forEach((r, i) => {
            expect(r.index).toBe(i);
            expect(Number.isInteger(r.minutes) && r.minutes >= 1 && r.minutes <= 600).toBe(true);
            expect(r.label).toMatch(/^[A-Za-z0-9 ×:,.]{1,80}$/);
            expect(Object.keys(r).sort()).toEqual(['hard', 'index', 'kind', 'label', 'minutes']);
          });
        }
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('sends nothing for a week with no runs or more than a week holds', () => {
    const limits = aiRunConstraints(answers, week);
    expect(aiRunWeek([], limits)).toBeNull();
    expect(aiRunWeek(Array.from({ length: 8 }, () => week.runs[0]), limits)).toBeNull();
  });

  it('takes the running profile off the answers and leaves the rest as it was', () => {
    const out = answersForCoach(answers);
    expect('runner' in out).toBe(false);
    expect(out).toEqual(withSchedule(lifter));
  });
});

describe('a placing from the coach that keeps every rule', () => {
  it('is kept, with each run put on from the app’s own copy', () => {
    const raw = coach([0, 2, 4], GOOD);
    const res = build(raw);
    expect(res.placedBy).toBe('coach');
    expect(res.problems).toEqual([]);
    const { plan } = res;
    expect(isValidPlan(plan)).toBe(true);
    expect(plan.days.map((d) => d.dayOfWeek)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(runDayOf(plan, 'tempo')).toEqual([3]);
    expect(runDayOf(plan, 'long')).toEqual([5]);
    expect(runDayOf(plan, 'easy')).toEqual([1, 2]);
    // The rules would have put the tempo run on Monday: the coach's days win.
    expect(runDayOf(ruled(raw), 'tempo')).toEqual([0]);
    // Every run of the week once, exactly as the program built it.
    expect(runsOf(plan)).toEqual([week.runs[0], week.runs[3], week.runs[1], week.runs[2]]);
    // The coach's lifts, title and note are kept.
    expect(plan.rationale).toBe('Coach rationale.');
    expect(plan.source).toBe('ai');
    expect(plan.weekStart).toBe(WEEK);
    expect(plan.days.filter((d) => d.exercises.length).map((d) => [d.title, d.exercises])).toEqual([0, 2, 4].map((d) => [`Coach day ${d}`, LEGS]));
    // Nothing the coach wrote about a run survives, and the marker is not saved.
    for (const d of plan.days) {
      for (const c of d.cardio ?? []) {
        expect(c.machine).toBe('treadmill');
        expect(c.minutes).toBe(plannedMinutes(c.run!));
        expect(c.name).not.toMatch(/Coach/);
        expect(c.cue).not.toMatch(/Coach/);
      }
    }
    expect(plan.days.find((d) => d.dayOfWeek === 1)).toMatchObject({ id: 'day-1', title: 'Easy run', exercises: [] });
    expect(JSON.stringify(plan)).not.toMatch(/runIndex|Coach run (name|cue)/);
  });

  it('ignores run steps, length and names the coach wrote, in favour of the app’s run', () => {
    const invented = { kind: 'intervals', week: 1, of: 2, blocks: [{ reps: 20, steps: [{ kind: 'hard', seconds: 600 }] }] };
    const runs = { ...GOOD, 1: [mark(0, { minutes: 200, name: 'Sprint session', run: invented, blocks: invented.blocks, kind: 'intervals' })] };
    const res = build(coach([0, 2, 4], runs));
    expect(res.placedBy).toBe('coach');
    const item = res.plan.days.find((d) => d.dayOfWeek === 1)!.cardio![0];
    expect(item).toEqual({ machine: 'treadmill', name: 'Easy run', minutes: 30, inclinePct: null, cue: expect.any(String), run: week.runs[0] });
    expect(JSON.stringify(res.plan)).not.toMatch(/Sprint|intervals/);
  });

  it('drops other cardio the coach left on a run day, and a run the coach wrote out itself', () => {
    const walk = { machine: 'treadmill', name: 'Coach walk', minutes: 10, inclinePct: 4, cue: 'Coach cue.', runIndex: null };
    const made = { machine: 'outdoor', name: 'Coach own run', minutes: 20, inclinePct: null, cue: '', runIndex: null, run: week.runs[2] };
    const res = build(coach([0, 2, 4], { ...GOOD, 0: [walk, made], 2: [walk, mark(3)] }));
    expect(res.placedBy).toBe('coach');
    expect(res.plan.days.find((d) => d.dayOfWeek === 2)!.cardio).toHaveLength(1);
    // A walk on a lifting day with no run goes too: on a runner's plan the runs are the only cardio.
    expect(res.plan.days.find((d) => d.dayOfWeek === 0)!.cardio).toEqual([]);
    expect(res.plan.days.flatMap((d) => d.cardio ?? []).every((c) => c.run)).toBe(true);
    expect(runsOf(res.plan)).toHaveLength(4);
  });

  it('may differ from the rules in every way the rules only prefer', () => {
    // Tempo on a leg day and the long run the day after one: allowed, and said on the screen instead.
    expect(checkAiRunPlacement(readAiRunPlan(coach([0, 2, 4], { 0: [mark(1)], 1: [mark(0)], 3: [mark(3)], 5: [mark(2)] }))!, week.runs, aiRunConstraints(answers, week))).toEqual([]);
  });
});

describe('a placing from the coach that breaks a rule', () => {
  const blackout = withSchedule({ ...lifter, blackoutDays: [3], runner: racer });
  const picked = withSchedule({ ...lifter, trainingDays: [0, 2, 4], runner: racer });
  const afterHard = { ...answers, runner: { ...racer, prevHardDay: 6 } };
  const cases: [string, AiPlacementProblem, unknown, OnboardingAnswers?][] = [
    ['a run is missing', 'missing_run', coach([0, 2, 4], { 1: [mark(0)], 3: [mark(1)], 5: [mark(2)] })],
    ['no run is placed at all', 'missing_run', coach([0, 2, 4], {})],
    ['a run is on two days', 'duplicate_run', coach([0, 2, 4], { ...GOOD, 6: [mark(0)] })],
    ['a run index is not one of the week’s runs', 'unknown_run', coach([0, 2, 4], { ...GOOD, 2: [mark(4)] })],
    ['a run is on a blacked-out day', 'blackout_day', coach([0, 2, 4], GOOD), blackout],
    ['two hard runs are on back-to-back days', 'hard_runs_close', coach([0, 2, 4], { 1: [mark(0)], 2: [mark(3)], 4: [mark(1)], 5: [mark(2)] })],
    ['a hard run is the day after last week’s last hard run', 'hard_after_last_week', coach([0, 2, 4], { 0: [mark(1)], 1: [mark(0)], 3: [mark(3)], 5: [mark(2)] }), afterHard],
    ['two runs share a day', 'two_runs_one_day', coach([0, 2, 4], { 1: [mark(0), mark(3)], 3: [mark(1)], 5: [mark(2)] })],
    ['no day is left without a run or a lift', 'no_rest_day', coach([0, 2, 4], { 1: [mark(0)], 3: [mark(1)], 5: [mark(2)], 6: [mark(3)] })],
    ['a lifting day was dropped', 'strength_days', coach([0, 2], GOOD)],
    ['a lifting day was added', 'strength_days', coach([0, 2, 4, 6], GOOD)],
    ['a lifting day moved off a day the person picked', 'strength_days', coach([0, 1, 4], { 2: [mark(0)], 3: [mark(1)], 4: [mark(3)], 5: [mark(2)] }), picked],
    ['a day of other cardio was added', 'strength_days', coach([0, 2, 4], { ...GOOD, 6: [{ machine: 'bike', name: 'Spin', minutes: 20, inclinePct: null, cue: '', runIndex: null }] })],
    ['the long run is off the day the person picked', 'long_run_day', coach([0, 2, 4], { 1: [mark(0)], 2: [mark(3)], 3: [mark(1)], 6: [mark(2)] })],
    ['a day is listed twice', 'bad_days', { ...coach([0, 2, 4], GOOD), days: [...coach([0, 2, 4], GOOD).days, { id: 'day-1', dayOfWeek: 1, title: 'Again', exercises: [], cardio: [mark(0)] }] }],
  ];

  it.each(cases)('uses the rules’ placing and keeps the coach’s lifts when %s', (_name, problem, raw, a = answers) => {
    const res = build(raw, a);
    expect(res.placedBy).toBe('rules');
    expect(res.problems).toContain(problem);
    // Not repaired in part: it is exactly what the rules place around the coach's lifts.
    const lifts = (raw as ReturnType<typeof coach>).days.filter((d) => d.exercises.length > 0);
    if (problem !== 'bad_days') expect(res.plan).toEqual(ruled(raw, a));
    expect(res.plan.days.filter((d) => d.exercises.length > 0).map((d) => d.exercises)).toEqual(lifts.map((d) => d.exercises));
    // The coach's words about the lifts stay, and one sentence written by the rules says where the runs really are.
    expect(res.plan.rationale).toMatch(/^Coach rationale\. Your runs this week are on [A-Za-z, ]+, placed around your lifting days\.$/);
    expect(res.plan.source).toBe('ai');
    // Every run of the week is still there once, from the app's own copy.
    expect(runsOf(res.plan).map((r) => JSON.stringify(r)).sort()).toEqual(runsOf(replaceRuns(buildRulePlan(a, TODAY), a, TODAY, []).plan).map((r) => JSON.stringify(r)).sort());
    expect(JSON.stringify(res.plan)).not.toMatch(/runIndex|Coach run (name|cue)/);
    expect(isValidPlan(res.plan)).toBe(true);
  });

  it('uses the rules’ placing when the runs were never sent', () => {
    const raw = coach([0, 2, 4], GOOD);
    const res = coachRunnerPlan(raw, answers, week, TODAY, WEEK, false)!;
    expect(res.placedBy).toBe('rules');
    expect(res.plan).toEqual(ruled(raw));
  });

  it('keeps race week limits: the long run early enough, and the day before the race free', () => {
    const c: AiRunConstraints = { ...aiRunConstraints(answers, week), latestLongRunDay: 3, keepFreeDays: [6] };
    const check = (runs: Record<number, unknown[]>) => checkAiRunPlacement(readAiRunPlan(coach([0, 2, 4], runs))!, week.runs, c);
    // Saturday is too late for the long run now, so it does not have to be there.
    expect(check({ 1: [mark(1)], 2: [mark(0)], 3: [mark(2)], 4: [mark(3)] })).toEqual([]);
    expect(check(GOOD)).toEqual(['long_run_late']);
    expect(check({ 1: [mark(1)], 3: [mark(2)], 4: [mark(3)], 6: [mark(0)] })).toEqual(['keep_free_day']);
  });

  it('holds the race to race day, even on a blacked-out day, and nothing else to a blacked-out day', () => {
    const runs: { kind: RunKind }[] = [{ kind: 'easy' }, { kind: 'easy' }, { kind: 'race' }];
    const c: AiRunConstraints = { ...aiRunConstraints(answers, week), blackoutDays: [5, 6], raceDay: 6, longRunDay: 5 };
    const check = (placed: Record<number, unknown[]>) => checkAiRunPlacement(readAiRunPlan(coach([0, 2, 4], placed))!, runs, c);
    expect(check({ 1: [mark(0)], 3: [mark(1)], 6: [mark(2)] })).toEqual([]);
    expect(check({ 1: [mark(0)], 3: [mark(2)], 4: [mark(1)] })).toEqual(['race_day']);
    expect(check({ 1: [mark(0)], 5: [mark(1)], 6: [mark(2)] })).toEqual(['blackout_day']);
  });

  it('does not ask for the long run on its day when that day is not open', () => {
    const c = aiRunConstraints(answers, week);
    const sunday = { 1: [mark(0)], 2: [mark(3)], 3: [mark(1)], 6: [mark(2)] };
    const check = (limits: AiRunConstraints) => checkAiRunPlacement(readAiRunPlan(coach([0, 2, 4], sunday))!, week.runs, limits);
    expect(check(c)).toEqual(['long_run_day']);
    expect(check({ ...c, blackoutDays: [5] })).toEqual([]);
    expect(check({ ...c, longRunDay: null })).toEqual([]);
  });

  it('counts Sunday and Monday of one week as back to back', () => {
    const c = { ...aiRunConstraints(answers, week), longRunDay: 6 };
    expect(checkAiRunPlacement(readAiRunPlan(coach([0, 2, 4], { 0: [mark(1)], 1: [mark(0)], 3: [mark(3)], 6: [mark(2)] }))!, week.runs, c)).toEqual(['hard_runs_close']);
  });
});

describe('output that is not what the coach was asked for', () => {
  const badIndexes: unknown[] = [-1, 1.5, Number.NaN, Infinity, '1', true, {}, [], 2 ** 60];

  it.each(badIndexes)('treats run index %p as no run of the week', (bad) => {
    const res = build(coach([0, 2, 4], { ...GOOD, 1: [mark(bad)] }));
    expect(res.placedBy).toBe('rules');
    expect(res.problems).toContain('unknown_run');
    expect(res.plan).toEqual(ruled(coach([0, 2, 4], {})));
  });

  it('reads a bounded number of run marks from a huge cardio list', () => {
    const many = Array.from({ length: 20000 }, (_, i) => mark(i % 4));
    const read = readAiRunPlan(coach([0, 2, 4], { 1: many }))!;
    expect(read.days.find((d) => d.dayOfWeek === 1)!.runIndexes).toHaveLength(8);
    const res = build(coach([0, 2, 4], { 1: many }));
    expect(res.placedBy).toBe('rules');
    expect(res.plan).toEqual(ruled(coach([0, 2, 4], {})));
    expect(runsOf(res.plan)).toHaveLength(4);
  });

  it('keeps at most three other cardio items a day, as before', () => {
    const walks = Array.from({ length: 5000 }, () => ({ machine: 'bike', name: 'Spin', minutes: 10, inclinePct: null, cue: '', runIndex: null, extra: 'x'.repeat(100) }));
    const read = readAiRunPlan(coach([0, 2, 4], { 0: walks }))!;
    expect(read.days[0].cardio).toHaveLength(3);
    expect(JSON.stringify(read.days[0].cardio)).not.toMatch(/extra|runIndex/);
  });

  it('falls back on a plan with far too many days without keeping any of the coach’s runs', () => {
    const raw = coach([0, 2, 4], GOOD);
    const days = Array.from({ length: 300 }, (_, i) => ({ ...raw.days[i % raw.days.length] }));
    const res = build({ ...raw, days });
    expect(res.placedBy).toBe('rules');
    expect(res.problems).toContain('bad_days');
    expect(JSON.stringify(res.plan)).not.toMatch(/runIndex|Coach run (name|cue)/);
  });

  it('turns away a plan that is not a list of days, so the starter plan is used', () => {
    const raw = coach([0, 2, 4], GOOD);
    for (const bad of [null, undefined, 'plan', 7, {}, { days: 'x' }, { ...raw, days: [null] }, { ...raw, days: [...raw.days, 'day'] }, { ...raw, days: [{ ...raw.days[0], exercises: 'squats' }] }, { ...raw, days: [] }, { ...raw, rationale: 5 }]) {
      expect(coachRunnerPlan(bad, answers, week, TODAY, WEEK)).toBeNull();
    }
    // Only run days and no lifts is not a strength plan either.
    expect(coachRunnerPlan(coach([], GOOD), answers, week, TODAY, WEEK)).toBeNull();
    // And never for someone who does not run.
    expect(coachRunnerPlan(raw, withSchedule(lifter), week, TODAY, WEEK)).toBeNull();
  });

  it('rejects a run-only day that is not a day of the week', () => {
    const raw = coach([0, 2, 4], GOOD);
    for (const dayOfWeek of [7, -1, 1.5, '1', null]) {
      const days = raw.days.map((d) => (d.dayOfWeek === 1 ? { ...d, dayOfWeek } : d));
      const res = coachRunnerPlan({ ...raw, days }, answers, week, TODAY, WEEK)!;
      expect(res.placedBy).toBe('rules');
      expect(res.problems).toContain('bad_days');
    }
  });

  it('ignores extra keys on a run item and on the plan', () => {
    const res = build({ ...coach([0, 2, 4], { ...GOOD, 5: [mark(2, { distanceMi: 99, week: 50, hard: false, kind: 'easy' })] }), runWeek: { runs: [] } });
    expect(res.placedBy).toBe('coach');
    expect(res.plan.days.find((d) => d.dayOfWeek === 5)!.cardio![0].run).toEqual(week.runs[2]);
  });
});

describe('the line about what the week’s runs gave up', () => {
  // Monday is a leg day; Wednesday and Friday are upper body.
  const mixed = (d: number) => (d === 0 ? LEGS : UPPER);

  it('describes the coach’s placing, not the one the rules would have made', () => {
    // The coach put the tempo run on the leg day; the rules would not have.
    const raw = coach([0, 2, 4], { 0: [mark(1)], 1: [mark(0)], 3: [mark(3)], 5: [mark(2)] }, mixed);
    const res = build(raw);
    expect(res.placedBy).toBe('coach');
    expect(placementNote(replaceRuns(res.plan, answers, TODAY, []))).toBeNull();
    expect(planPlacement(res.plan, answers, TODAY)).toMatchObject({ unplaced: [], compromises: ['on_leg_day'] });
    expect(runWeekNote(res.plan, answers, TODAY, [])).toMatch(/shares a day with leg work/);
  });

  it('does not repeat a compromise of the rules’ placing that the coach’s placing does not have', () => {
    const raw = coach([0, 2, 4], GOOD);
    const res = build(raw);
    expect(replaceRuns(res.plan, answers, TODAY, []).compromises).toContain('on_leg_day');
    expect(planPlacement(res.plan, answers, TODAY).compromises).toEqual(['after_leg_day']);
    // Every lifting day here is squat and row, a full-body day, so the screen has no leg-day line at all.
    expect(placementNote(planPlacement(res.plan, answers, TODAY))).toMatch(/day after a leg day/);
    expect(runWeekNote(res.plan, answers, TODAY, [])).toBeNull();
    // With a leg day of its own in the week, the line is about the coach's placing: after a leg day, not on one.
    const split = build(coach([0, 2, 4], GOOD, (d) => (d === 2 ? UPPER : LEGS)));
    expect(split.placedBy).toBe('coach');
    const said = runWeekNote(split.plan, answers, TODAY, []);
    expect(said).toBe(placementNote(planPlacement(split.plan, answers, TODAY)));
    expect(said).toMatch(/day after a leg day/);
    // With no leg day next to a hard run there is nothing to say.
    const clear = build(coach([0, 2, 4], { 1: [mark(0)], 3: [mark(1)], 4: [mark(3)], 5: [mark(2)] }, (d) => (d === 4 || d === 2 ? UPPER : LEGS)));
    expect(clear.placedBy).toBe('coach');
    expect(runWeekNote(clear.plan, answers, TODAY, [])).toBeNull();
  });

  it('is unchanged for a plan the rules placed', () => {
    const plan = replaceRuns(buildRulePlan(answers, TODAY), answers, TODAY, []);
    expect(runWeekNote(plan.plan, answers, TODAY, [])).toBe(placementNote(plan, plan.plan.days));
    expect(planPlacement(plan.plan, answers, TODAY).compromises.sort()).toEqual([...plan.compromises].sort());
  });

  it('says when a run of the week is not on the plan', () => {
    const res = build(coach([0, 2, 4], GOOD));
    const short = { ...res.plan, days: res.plan.days.filter((d) => d.dayOfWeek !== 1) };
    expect(planPlacement(short, answers, TODAY).unplaced).toEqual([week.runs[0]]);
  });
});
