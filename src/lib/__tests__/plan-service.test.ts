import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { cleanPlanCardio } from '../cardio';
import { applySchedule, buildRulePlan, withRuleCardio, withSchedule } from '../plan';
import { generatePlan } from '../plan-service';
import { replaceRuns, runsOf, runsReplaceCardio } from '../run-plan';
import { planRunWeek } from '../run-program';
import type { OnboardingAnswers, RunnerProfile, WeeklyPlan } from '../types';

jest.mock('../local-storage', () => ({}));
// The plan service, answered by the test. `mockCall` gets what the app sent.
const mockCall = jest.fn<(request: unknown) => Promise<{ data: unknown }>>();
const mockCallable = jest.fn<(functions: unknown, name: string, options: unknown) => unknown>();
jest.mock('firebase/functions', () => ({
  httpsCallable: (functions: unknown, name: string, options: unknown) => {
    mockCallable(functions, name, options);
    return (request: unknown) => mockCall(request);
  },
}));
jest.mock('../firebase', () => ({ firebase: { functions: { region: 'test' } }, backendConfigured: true }));

// Monday 16 November 2026.
const TODAY = new Date(2026, 10, 16, 9, 0);
const WEEK = '2026-11-16';

const lifter: OnboardingAnswers = { goals: ['health'], goalNote: 'Feel stronger', experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
/** This week: 0 easy, 1 tempo, 2 long, 3 easy. */
const racer: RunnerProfile = {
  goal: '10k',
  ability: 'run_30min',
  runsPerWeek: 4,
  surface: 'treadmill',
  startedOn: '2026-10-05',
  step: 5,
  stepWeek: WEEK,
  longRunDay: 5,
  raceDate: '2027-03-20',
  prevHardDay: 5,
  runDays: [1, 3, 5],
};
const runnerAnswers: OnboardingAnswers = { ...lifter, runner: racer };

const lift = (d: number, cardio: unknown[] = []) => ({
  id: `day-${d}`,
  dayOfWeek: d,
  title: `Coach day ${d}`,
  exercises: [{ name: 'Coach squat', sets: 3, reps: 8, timed: false, startWeightLb: 25, cue: 'Coach cue.' }],
  cardio,
});
const runDay = (d: number, cardio: unknown[]) => ({ id: `day-${d}`, dayOfWeek: d, title: 'Coach run day', exercises: [], cardio });
const mark = (runIndex: number | null) => ({ machine: 'outdoor', name: 'Coach run name', minutes: 5, inclinePct: null, cue: 'Coach run cue.', runIndex });
const walk = (runIndex?: null) => ({ machine: 'treadmill', name: 'Incline walk', minutes: 12, inclinePct: 5, cue: 'Coach walk cue.', ...(runIndex === null ? { runIndex } : {}) });
const reply = (days: unknown[]) => ({ data: { plan: { weekStart: WEEK, source: 'ai', rationale: 'Coach rationale.', days } } });

const sent = () => mockCall.mock.calls[0][0] as { answers: Record<string, unknown>; weekStart: string; runWeek?: Record<string, unknown> };

beforeEach(() => {
  jest.useFakeTimers({ now: TODAY });
  mockCall.mockReset();
  mockCallable.mockReset();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('a plan for a runner from the AI coach', () => {
  it('sends the week’s runs and where they may go, and not the running profile', async () => {
    mockCall.mockResolvedValue(reply([lift(0), lift(2), lift(4)]));
    await generatePlan(runnerAnswers, true);
    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCallable).toHaveBeenCalledWith({ region: 'test' }, 'generatePlan', { timeout: 120_000 });
    const request = sent();
    expect(Object.keys(request).sort()).toEqual(['answers', 'runWeek', 'weekStart']);
    expect(request.weekStart).toBe(WEEK);
    // The answers are what a lifter's would be: no running profile at all.
    expect(request.answers).toEqual(lifter);
    expect('runner' in request.answers).toBe(false);
    expect(request.runWeek).toEqual({
      runs: [
        { index: 0, kind: 'easy', minutes: 30, label: 'Easy run 20 min', hard: false },
        { index: 1, kind: 'tempo', minutes: 30, label: 'Tempo run 20 min, 10 min steady', hard: true },
        { index: 2, kind: 'long', minutes: 58, label: 'Long run 48 min', hard: true },
        { index: 3, kind: 'easy', minutes: 30, label: 'Easy run 20 min', hard: false },
      ],
      blackoutDays: [],
      longRunDay: 5,
      raceDay: null,
      runDays: [1, 3, 5],
      prevHardDay: 5,
      latestLongRunDay: null,
      keepFreeDays: [],
    });
    // Nothing else about the runner goes: no profile, run steps, race date, notes or history.
    expect(JSON.stringify(request)).not.toMatch(/runner|blocks|steps|seconds|raceDate|2027|startedOn|stepWeek|ability|surface|treadmill|notes|sessions|history|effort|splits|distance/i);
  });

  it('keeps the days the coach chose for the runs when they break no rule', async () => {
    mockCall.mockResolvedValue(reply([lift(0), runDay(1, [mark(0)]), lift(2, [mark(3)]), runDay(3, [mark(1)]), lift(4), runDay(5, [mark(2)])]));
    const plan = await generatePlan(runnerAnswers, true);
    const week = planRunWeek(racer, runnerAnswers, TODAY);
    expect(plan.source).toBe('ai');
    expect(plan.rationale).toBe('Coach rationale.');
    expect(plan.weekStart).toBe(WEEK);
    expect(plan.days.map((d) => [d.dayOfWeek, d.exercises.length > 0, (d.cardio ?? []).map((c) => c.run?.kind)])).toEqual([
      [0, true, []],
      [1, false, ['easy']],
      [2, true, ['easy']],
      [3, false, ['tempo']],
      [4, true, []],
      [5, false, ['long']],
    ]);
    expect(runsOf(plan)).toEqual([week.runs[0], week.runs[3], week.runs[1], week.runs[2]]);
    expect(JSON.stringify(plan)).not.toMatch(/runIndex|Coach run (name|cue)/);
    // Not what the rules would have done with the same lifts.
    const lifts = { ...reply([lift(0), lift(2), lift(4)]).data.plan } as unknown as WeeklyPlan;
    expect(plan.days).not.toEqual(replaceRuns(lifts, runnerAnswers, TODAY).plan.days);
  });

  it('places the runs by the rules around the coach’s lifts when the coach’s days break a rule', async () => {
    // Tempo on Friday and the long run on Saturday: back to back.
    mockCall.mockResolvedValue(reply([lift(0), runDay(1, [mark(0)]), lift(2, [mark(3)]), lift(4, [mark(1)]), runDay(5, [mark(2)])]));
    const plan = await generatePlan(runnerAnswers, true);
    const lifts = { ...reply([lift(0), lift(2), lift(4)]).data.plan } as unknown as WeeklyPlan;
    expect(plan).toEqual(runsReplaceCardio(replaceRuns(lifts, runnerAnswers, TODAY).plan));
    expect(plan.days.filter((d) => d.exercises.length > 0).map((d) => d.title)).toEqual(['Coach day 0', 'Coach day 2', 'Coach day 4']);
    expect(runsOf(plan)).toHaveLength(4);
  });

  it('places the runs by the rules when an older plan service sends back no run marks', async () => {
    mockCall.mockResolvedValue(reply([lift(0, [walk()]), lift(2), lift(4)]));
    const plan = await generatePlan(runnerAnswers, true);
    const lifts = { ...reply([lift(0, [walk()]), lift(2), lift(4)]).data.plan } as unknown as WeeklyPlan;
    expect(plan).toEqual(runsReplaceCardio(replaceRuns(lifts, runnerAnswers, TODAY).plan));
  });

  it.each([
    ['the call fails', () => mockCall.mockRejectedValue(new Error('unavailable'))],
    ['nothing comes back', () => mockCall.mockResolvedValue({ data: {} })],
    ['the plan has no days', () => mockCall.mockResolvedValue(reply([]))],
    ['the plan is not a plan', () => mockCall.mockResolvedValue({ data: { plan: { days: [null] } } })],
  ])('builds the starter plan with the rules’ runs when %s', async (_name, arrange) => {
    arrange();
    const plan = await generatePlan(runnerAnswers, true);
    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(plan).toEqual(replaceRuns(buildRulePlan(runnerAnswers, TODAY), runnerAnswers, TODAY).plan);
    expect(plan.source).toBe('rules');
  });

  it('does not call the coach for someone signed out', async () => {
    const plan = await generatePlan(runnerAnswers, false);
    expect(mockCall).not.toHaveBeenCalled();
    expect(plan).toEqual(replaceRuns(buildRulePlan(runnerAnswers, TODAY), runnerAnswers, TODAY).plan);
  });
});

describe('a plan for someone who does not run', () => {
  /** generatePlan for a lifter exactly as it was before the coach placed runs. */
  function before(picked: OnboardingAnswers, raw: { days?: unknown } | undefined): WeeklyPlan {
    const answers = withSchedule(picked);
    const days = raw?.days as { exercises?: unknown; cardio?: unknown }[] | undefined;
    const plan = {
      ...(raw ?? {}),
      weekStart: WEEK,
      days: Array.isArray(days) ? days.map((d) => ({ ...d, exercises: d.exercises ?? [], cardio: cleanPlanCardio(d.cardio) })) : [],
    } as unknown as WeeklyPlan;
    return applySchedule(plan, answers);
  }

  const lifters: [string, OnboardingAnswers][] = [
    ['plain answers', lifter],
    ['picked days and a blackout', { ...lifter, daysPerWeek: 4, trainingDays: [0, 1, 3, 5], blackoutDays: [1] }],
    ['a cleared running profile', { ...lifter, runner: null }],
    ['strength only at home', { ...lifter, goals: ['strength'], equipment: 'dumbbells', limitations: ['knees'] }],
  ];

  it.each(lifters)('sends only the answers and the week, with %s', async (_name, picked) => {
    mockCall.mockResolvedValue(reply([lift(0), lift(2), lift(4)]));
    await generatePlan(picked, true);
    const answers = withSchedule(picked);
    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sent())).toBe(JSON.stringify({ answers, weekStart: WEEK }));
    expect(Object.keys(sent())).toEqual(['answers', 'weekStart']);
  });

  it.each(lifters)('gets the same plan as before from the same reply, with %s', async (_name, picked) => {
    const replies = [
      // An older plan service: no run marks.
      reply([lift(1, [walk()]), lift(2), lift(4, [walk()]), runDay(6, [walk()])]),
      // The new one: every cardio item has a null mark.
      reply([lift(1, [walk(null)]), lift(2), lift(4, [walk(null)]), runDay(6, [walk(null)])]),
      // A mark that should never come back for a lifter is just dropped with the other unknown keys.
      reply([lift(0, [mark(0)]), lift(3), lift(5, [{ ...mark(2), minutes: 500 }])]),
      reply([lift(0), lift(2), lift(4)]),
    ];
    for (const r of replies) {
      mockCall.mockReset();
      mockCall.mockResolvedValue(r);
      const plan = await generatePlan(picked, true);
      expect(JSON.stringify(plan)).toBe(JSON.stringify(before(picked, r.data.plan)));
      expect(JSON.stringify(plan)).not.toMatch(/runIndex/);
    }
    // The first two replies differ only by the null mark, and give the same plan.
    expect(JSON.stringify(before(picked, replies[0].data.plan))).toBe(JSON.stringify(before(picked, replies[1].data.plan)));
  });

  it.each(lifters)('gets the same starter plan as before when the call fails, with %s', async (_name, picked) => {
    mockCall.mockRejectedValue(new Error('unavailable'));
    const answers = withSchedule(picked);
    expect(JSON.stringify(await generatePlan(picked, true))).toBe(JSON.stringify(withRuleCardio(buildRulePlan(answers), answers)));
    mockCall.mockResolvedValue({ data: { plan: { rationale: 'x', days: [] } } });
    expect(JSON.stringify(await generatePlan(picked, true))).toBe(JSON.stringify(withRuleCardio(buildRulePlan(answers), answers)));
  });
});
