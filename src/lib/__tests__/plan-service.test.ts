import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { cleanPlanCardio } from '../cardio';
import { applySchedule, buildRulePlan, withRuleCardio, withSchedule } from '../plan';
import { generatePlan } from '../plan-service';
import { aiRunConstraints, checkAiRunPlacement, coachRunnerPlan, readAiRunPlan } from '../run-ai';
import { hasRun, replaceRuns, ruledRationale, runsOf, runsReplaceCardio, weekDone } from '../run-plan';
import { planRunWeek } from '../run-program';
import type { OnboardingAnswers, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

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
/** Every new plan says when its workouts were first on the calendar. */
const STARTED = TODAY.toISOString();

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
    expect(plan.days).not.toEqual(replaceRuns(lifts, runnerAnswers, TODAY, []).plan.days);
  });

  it('places the runs by the rules around the coach’s lifts when the coach’s days break a rule', async () => {
    // Tempo on Friday and the long run on Saturday: back to back.
    mockCall.mockResolvedValue(reply([lift(0), runDay(1, [mark(0)]), lift(2, [mark(3)]), lift(4, [mark(1)]), runDay(5, [mark(2)])]));
    const plan = await generatePlan(runnerAnswers, true);
    const lifts = { ...reply([lift(0), lift(2), lift(4)]).data.plan } as unknown as WeeklyPlan;
    expect(plan).toEqual({ ...runsReplaceCardio(replaceRuns(lifts, runnerAnswers, TODAY, []).plan), startedOn: STARTED });
    expect(plan.days.filter((d) => d.exercises.length > 0).map((d) => d.title)).toEqual(['Coach day 0', 'Coach day 2', 'Coach day 4']);
    expect(runsOf(plan)).toHaveLength(4);
  });

  it('places the runs by the rules when an older plan service sends back no run marks', async () => {
    mockCall.mockResolvedValue(reply([lift(0, [walk()]), lift(2), lift(4)]));
    const plan = await generatePlan(runnerAnswers, true);
    const lifts = { ...reply([lift(0, [walk()]), lift(2), lift(4)]).data.plan } as unknown as WeeklyPlan;
    expect(plan).toEqual({ ...runsReplaceCardio(replaceRuns(lifts, runnerAnswers, TODAY, []).plan), startedOn: STARTED });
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
    expect(plan).toEqual(replaceRuns(buildRulePlan(runnerAnswers, TODAY), runnerAnswers, TODAY, []).plan);
    expect(plan.source).toBe('rules');
  });

  it('does not call the coach for someone signed out', async () => {
    const plan = await generatePlan(runnerAnswers, false);
    expect(mockCall).not.toHaveBeenCalled();
    expect(plan).toEqual(replaceRuns(buildRulePlan(runnerAnswers, TODAY), runnerAnswers, TODAY, []).plan);
  });
});

describe('when a plan started', () => {
  it('is now for every new plan, whatever the coach sends back', async () => {
    for (const picked of [lifter, runnerAnswers]) {
      mockCall.mockResolvedValue({ data: { plan: { ...(reply([lift(0), lift(2), lift(4)]).data.plan), startedOn: '2020-01-01T00:00:00.000Z' } } });
      expect((await generatePlan(picked, true)).startedOn).toBe(STARTED);
      expect((await generatePlan(picked, false)).startedOn).toBe(STARTED);
    }
    mockCall.mockResolvedValue({ data: { plan: { ...(reply(goodDays()).data.plan), startedOn: 'x' } } });
    expect((await generatePlan(runnerAnswers, true)).startedOn).toBe(STARTED);
  });
});

describe('a plan for someone who does not run', () => {
  /** generatePlan for a lifter exactly as it was before the coach placed runs, but for the day the plan started. */
  function before(picked: OnboardingAnswers, raw: { days?: unknown } | undefined): WeeklyPlan {
    const answers = withSchedule(picked);
    const days = raw?.days as { exercises?: unknown; cardio?: unknown }[] | undefined;
    const plan = {
      ...(raw ?? {}),
      weekStart: WEEK,
      startedOn: STARTED,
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
    // Byte for byte what a lifter always sent. An empty `runner` left by stopping the running plan is the one thing taken off.
    const { runner: _none, ...answers } = withSchedule(picked);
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

// ---------- Review 2 ----------

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const plainCardio = (plan: WeeklyPlan) => plan.days.flatMap((d) => (d.cardio ?? []).filter((c) => !c.run));
const runDaysOf = (plan: WeeklyPlan) => plan.days.filter(hasRun).map((d) => d.dayOfWeek);
/** The coach's good week: easy Tuesday, an easy run with Wednesday's lifts, tempo Thursday, long run Saturday. */
const goodDays = () => [lift(0), runDay(1, [mark(0)]), lift(2, [mark(3)]), runDay(3, [mark(1)]), lift(4), runDay(5, [mark(2)])];

describe('review 2, finding 2: what is sent to the coach', () => {
  it('never sends a running profile on any path, not even an empty one', async () => {
    mockCall.mockResolvedValue(reply([lift(0), lift(2), lift(4)]));
    // A runner: the profile is taken off.
    await generatePlan(runnerAnswers, true);
    // Someone who stopped the running plan: `runner` is still on their answers, as null.
    await generatePlan({ ...lifter, runner: null }, true);
    // A lifter who never ran.
    await generatePlan(lifter, true);
    expect(mockCall).toHaveBeenCalledTimes(3);
    for (const [request] of mockCall.mock.calls) {
      const r = request as { answers: Record<string, unknown> };
      expect('runner' in r.answers).toBe(false);
      expect(JSON.stringify(r)).not.toMatch(/"runner"/);
    }
    // A lifter's request is otherwise exactly their answers and the week.
    expect(mockCall.mock.calls[2][0]).toEqual({ answers: lifter, weekStart: WEEK });
    expect(mockCall.mock.calls[1][0]).toEqual({ answers: lifter, weekStart: WEEK });
  });
});

describe('review 2, finding 2: a runner’s plan has no cardio but the program’s runs, whatever the coach sends', () => {
  it('when the coach’s placing is used', async () => {
    const days = goodDays();
    // A finisher on the two lifting days that have no run.
    days[0] = lift(0, [walk(null)]);
    days[4] = lift(4, [walk(null)]);
    mockCall.mockResolvedValue(reply(days));
    const plan = await generatePlan(runnerAnswers, true);
    expect(runDaysOf(plan)).toEqual([1, 2, 3, 5]);
    expect(plainCardio(plan)).toEqual([]);
    expect(plan.rationale).toBe('Coach rationale.');
  });

  it('when the coach’s placing is turned down and the rules place the runs around the coach’s lifts', async () => {
    // Two hard runs back to back, and walks everywhere.
    mockCall.mockResolvedValue(reply([lift(0, [walk(null)]), runDay(1, [mark(0)]), lift(2, [mark(3), walk(null)]), runDay(3, [mark(1)]), lift(4, [mark(2)]), runDay(6, [walk(null)])]));
    const plan = await generatePlan(runnerAnswers, true);
    expect(plan.source).toBe('ai');
    expect(plan.days.filter((d) => d.exercises.length).map((d) => d.exercises[0].name)).toEqual(['Coach squat', 'Coach squat', 'Coach squat']);
    expect(runsOf(plan)).toHaveLength(4);
    expect(plainCardio(plan)).toEqual([]);
    // The day that was only a walk is gone with it.
    expect(plan.days.some((d) => d.exercises.length === 0 && !hasRun(d))).toBe(false);
  });

  it('when an older server answers with no run marked at all', async () => {
    // What the server sent before it knew about runs: cardio on every day, none of it one of the week's runs.
    mockCall.mockResolvedValue(reply([lift(0, [walk()]), lift(2, [walk()]), lift(4, [walk()]), runDay(5, [{ machine: 'outdoor', name: 'Easy jog', minutes: 30, inclinePct: null, cue: 'Easy.' }])]));
    const plan = await generatePlan(runnerAnswers, true);
    expect(runsOf(plan)).toHaveLength(4);
    expect(plainCardio(plan)).toEqual([]);
    expect(JSON.stringify(plan)).not.toMatch(/Incline walk|Easy jog/);
  });

  it('and when the runs were not sent at all', () => {
    const week = planRunWeek(racer, runnerAnswers, TODAY);
    const raw = reply([lift(0, [walk()]), lift(2, [walk()]), lift(4, [walk()])]).data.plan;
    const built = coachRunnerPlan(raw, runnerAnswers, week, TODAY, WEEK, false)!;
    expect(built.placedBy).toBe('rules');
    expect(plainCardio(built.plan)).toEqual([]);
    expect(runsOf(built.plan)).toHaveLength(4);
  });
});

describe('review 2, finding 2: the note never describes run days the plan does not have', () => {
  const coachNote = 'Your long run is on Saturday, so Friday’s lifts are lighter. Squats and rows build the base with light weights. I kept your running to easy efforts. Thursday is your tempo day.';
  const withNote = (days: unknown[]) => ({ data: { plan: { weekStart: WEEK, source: 'ai', rationale: coachNote, days } } });

  it('keeps the coach’s note when the coach’s placing is used', async () => {
    mockCall.mockResolvedValue(withNote(goodDays()));
    expect((await generatePlan(runnerAnswers, true)).rationale).toBe(coachNote);
  });

  it('on fallback drops every sentence that names a weekday or mentions running, and says where the runs really are', async () => {
    // The long run on Sunday, off the day the person picked: the placing is turned down.
    mockCall.mockResolvedValue(withNote([lift(0), runDay(1, [mark(0)]), lift(2, [mark(3)]), runDay(3, [mark(1)]), lift(4), runDay(6, [mark(2)])]));
    const plan = await generatePlan(runnerAnswers, true);
    const days = runDaysOf(plan);
    const list = days.map((d) => DAYS[d]);
    const said = `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
    expect(plan.rationale).toBe(`Squats and rows build the base with light weights. Your runs this week are on ${said}, placed around your lifting days.`);
    // Every weekday the note names has a run on it.
    for (const [i, name] of DAYS.entries()) expect([name, plan.rationale.includes(name)]).toEqual([name, days.includes(i)]);
  });

  it('is one simple rule, and doing it twice changes nothing', () => {
    const plan = replaceRuns(buildRulePlan(runnerAnswers, TODAY), runnerAnswers, TODAY, []).plan;
    const noted = { ...plan, rationale: coachNote };
    const once = ruledRationale(noted);
    expect(once).toMatch(/^Squats and rows build the base with light weights\. Your runs this week are on /);
    expect(ruledRationale({ ...plan, rationale: once })).toBe(once);
    // A note that is all about running leaves only the sentence the rules wrote.
    expect(ruledRationale({ ...plan, rationale: 'Run easy on Tuesday! Jog Thursday.' })).toMatch(/^Your runs this week are on /);
    // With no runs on the plan there is nothing to add.
    expect(ruledRationale({ days: [], rationale: 'Lift well.' })).toBe('Lift well.');
    for (const word of ['Mondays are', 'your 5K', 'a 10k', 'the race', 'two miles', 'tempo work', 'intervals', 'some cardio', 'jogging']) {
      expect([word, ruledRationale({ days: [], rationale: `Keep ${word} gentle. Lift well.` })]).toEqual([word, 'Lift well.']);
    }
  });

  it('is also what an AI plan gets when the rules move its runs later on', () => {
    mockCall.mockReset();
    const week = planRunWeek(racer, runnerAnswers, TODAY);
    const coachPlan = coachRunnerPlan(withNote(goodDays()).data.plan, runnerAnswers, week, TODAY, WEEK)!.plan;
    expect(coachPlan.rationale).toBe(coachNote);
    // The note is only rewritten when the runs really end up somewhere else.
    const spots = (plan: WeeklyPlan) => plan.days.flatMap((d) => (d.cardio ?? []).filter((c) => c.run).map((c) => `${d.dayOfWeek}:${c.run!.kind}`));
    const again = replaceRuns(coachPlan, runnerAnswers, TODAY, []).plan;
    expect(again.rationale === coachNote).toBe(JSON.stringify(spots(again)) === JSON.stringify(spots(coachPlan)));
    // Thursday is blacked out: the tempo run moves, and the note stops saying Thursday is the tempo day.
    const moved = replaceRuns(coachPlan, { ...runnerAnswers, blackoutDays: [3] }, TODAY, []).plan;
    expect(runDaysOf(moved)).not.toContain(3);
    expect(moved.rationale).not.toMatch(/Thursday|Saturday, so Friday/);
    expect(moved.rationale).toMatch(/^Squats and rows build the base with light weights\. Your runs this week are on /);
  });
});

describe('review 2, finding 1: the coach path keeps the runs already done', () => {
  // Wednesday 18 November 2026. Monday's easy run is done.
  const WED = new Date(2026, 10, 18, 9, 0);
  const done: WorkoutSession = {
    id: 'mon',
    userId: 'u',
    loggedBy: 'u',
    planDayId: 'day-0',
    title: 'Easy run',
    startedAt: new Date(2026, 10, 16, 18, 0).toISOString(),
    finishedAt: new Date(2026, 10, 16, 18, 30).toISOString(),
    sets: [],
    cardio: [{ machine: 'treadmill', durationSec: 1800, run: { kind: 'easy', source: 'manual', effort: 'right' } }],
  };
  /** Monday's easy run where it was done, the other easy run with Wednesday's lifts, tempo Thursday, long run Saturday. */
  const kept = () => [lift(0, [mark(0)]), lift(2, [mark(3)]), runDay(3, [mark(1)]), lift(4), runDay(5, [mark(2)])];
  const week = () => planRunWeek(racer, runnerAnswers, WED);
  const problems = (days: unknown[]) => checkAiRunPlacement(readAiRunPlan(reply(days).data.plan)!, week().runs, aiRunConstraints(runnerAnswers, week(), weekDone(week().runs, [done], WED)));

  beforeEach(() => {
    jest.setSystemTime(WED);
  });

  it('tells the coach which run is done and on which day, and the first day still open', async () => {
    mockCall.mockResolvedValue(reply(kept()));
    await generatePlan(runnerAnswers, true, [done]);
    const sentWeek = sent().runWeek as { runs: Record<string, unknown>[]; firstOpenDay?: number };
    expect(sentWeek.runs.map((r) => r.doneDay)).toEqual([0, undefined, undefined, undefined]);
    expect(sentWeek.runs.slice(1).every((r) => !('doneDay' in r))).toBe(true);
    expect(sentWeek.firstOpenDay).toBe(2);
    // Still nothing else about the runner, and nothing from the log but that one weekday.
    expect(JSON.stringify(sent())).not.toMatch(/runner|blocks|steps|seconds|raceDate|startedAt|durationSec|effort|sessions/i);
  });

  it('two runs done on the same day: the coach places one run a day, so the built-in rules place that week and keep both', async () => {
    // The other easy run was done on Monday evening too.
    const second: WorkoutSession = { ...done, id: 'mon2', startedAt: new Date(2026, 10, 16, 20, 0).toISOString(), finishedAt: new Date(2026, 10, 16, 20, 30).toISOString() };
    expect(weekDone(week().runs, [done, second], WED).fixed.map((f) => f.dayOfWeek)).toEqual([0, 0]);
    mockCall.mockResolvedValue(reply(kept()));
    const plan = await generatePlan(runnerAnswers, true, [done, second]);
    // The coach is not asked to place the runs,
    expect(sent().runWeek).toBeUndefined();
    // and both done runs are on Monday in the plan that comes back, with the tempo and the long run still to do.
    const monday = plan.days.find((d) => d.dayOfWeek === 0)!;
    expect((monday.cardio ?? []).map((c) => c.run?.kind)).toEqual(['easy', 'easy']);
    expect(runsOf(plan).map((r) => r.kind).sort()).toEqual(['easy', 'easy', 'long', 'tempo']);
  });

  it('adds neither field on a Monday with nothing done, so that request is exactly what it was', async () => {
    jest.setSystemTime(TODAY);
    mockCall.mockResolvedValue(reply(goodDays()));
    await generatePlan(runnerAnswers, true, []);
    const sentWeek = sent().runWeek as Record<string, unknown>;
    expect(Object.keys(sentWeek).sort()).toEqual(['blackoutDays', 'keepFreeDays', 'latestLongRunDay', 'longRunDay', 'prevHardDay', 'raceDay', 'runDays', 'runs']);
    expect(JSON.stringify(sentWeek)).not.toMatch(/doneDay|firstOpenDay/);
  });

  it('uses the coach’s placing when the done run is left where it was done', async () => {
    expect(problems(kept())).toEqual([]);
    mockCall.mockResolvedValue(reply(kept()));
    const plan = await generatePlan(runnerAnswers, true, [done]);
    expect(plan.days.map((d) => [d.dayOfWeek, (d.cardio ?? []).map((c) => c.run?.kind)])).toEqual([
      [0, ['easy']],
      [2, ['easy']],
      [3, ['tempo']],
      [4, []],
      [5, ['long']],
    ]);
  });

  it('turns down a placing that moves the done run, repeats it, or puts a run still to do on a day already gone', async () => {
    const moved = [lift(0), lift(2, [mark(3)]), runDay(3, [mark(1)]), lift(4, [mark(0)]), runDay(5, [mark(2)])];
    const twice = [lift(0, [mark(0)]), lift(2, [mark(3)]), runDay(3, [mark(1)]), lift(4, [mark(0)]), runDay(5, [mark(2)])];
    const past = [lift(0, [mark(0)]), runDay(1, [mark(3)]), lift(2), runDay(3, [mark(1)]), lift(4), runDay(5, [mark(2)])];
    expect(problems(moved)).toContain('done_run_moved');
    expect(problems(twice)).toContain('duplicate_run');
    expect(problems(past)).toEqual(['past_day']);
    for (const days of [moved, twice, past]) {
      mockCall.mockResolvedValue(reply(days));
      const plan = await generatePlan(runnerAnswers, true, [done]);
      // The rules place the week: Monday's easy run stays, once, and nothing still to do is before Wednesday.
      const easy = plan.days.filter((d) => (d.cardio ?? []).some((c) => c.run?.kind === 'easy')).map((d) => d.dayOfWeek);
      expect(easy[0]).toBe(0);
      expect(runsOf(plan).length).toBeLessThanOrEqual(4);
      expect(runDaysOf(plan).filter((d) => d !== 0).every((d) => d >= 2)).toBe(true);
      expect(plan.days.filter((d) => d.exercises.length).map((d) => d.exercises[0].name)).toEqual(['Coach squat', 'Coach squat', 'Coach squat']);
    }
  });

  it('keeps a hard run still to do 48 hours from a hard run already done', () => {
    // The long run was done on Tuesday instead: the tempo run cannot go on Wednesday.
    const longDone: WorkoutSession = { ...done, id: 'tue', startedAt: new Date(2026, 10, 17, 18, 0).toISOString(), cardio: [{ machine: 'treadmill', durationSec: 58 * 60, run: { kind: 'long', source: 'manual' } }] };
    const c = aiRunConstraints(runnerAnswers, week(), weekDone(week().runs, [longDone], WED));
    expect(c.doneDays).toEqual([null, null, 1, null]);
    expect(c.hardDoneDays).toEqual([1]);
    const days = [lift(0), runDay(1, [mark(2)]), lift(2, [mark(1)]), runDay(3, [mark(0)]), lift(4), runDay(5, [mark(3)])];
    expect(checkAiRunPlacement(readAiRunPlan(reply(days).data.plan)!, week().runs, c)).toEqual(['hard_runs_close']);
    const spaced = [lift(0), runDay(1, [mark(2)]), lift(2, [mark(0)]), runDay(3, [mark(1)]), lift(4), runDay(5, [mark(3)])];
    expect(checkAiRunPlacement(readAiRunPlan(reply(spaced).data.plan)!, week().runs, c)).toEqual([]);
  });

  it('places the rest by the rules on the plan the app builds itself', async () => {
    mockCall.mockRejectedValue(new Error('offline'));
    const plan = await generatePlan(runnerAnswers, true, [done]);
    expect(plan.source).toBe('rules');
    expect(plan.days.find((d) => d.dayOfWeek === 0)?.cardio?.some((c) => c.run?.kind === 'easy')).toBe(true);
    expect(runDaysOf(plan).filter((d) => d !== 0).every((d) => d >= 2)).toBe(true);
  });
});

describe('the training history that goes with a request', () => {
  const lifted = (daysAgo: number): WorkoutSession => ({
    id: `h${daysAgo}`,
    userId: 'u',
    loggedBy: 'u',
    planDayId: 'day-0',
    title: 'Full body A',
    startedAt: new Date(2026, 10, 16 - daysAgo, 8).toISOString(),
    finishedAt: new Date(2026, 10, 16 - daysAgo, 9).toISOString(),
    sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 25, reps: 10, effort: 'right' }],
    feel: 'good',
  });
  const history = { moves: [{ name: 'Goblet squat', weightLb: 25, reps: 10, timed: false, effort: 'right', times: 2 }], workoutsPerWeek: [2, 0], swappedAway: [] };

  it('is there for a lifter and for a runner who has been training', async () => {
    mockCall.mockResolvedValue(reply([lift(0), lift(2), lift(4)]));
    await generatePlan(lifter, true, [lifted(3), lifted(5)]);
    expect(sent()).toEqual({ answers: lifter, weekStart: WEEK, history });
    mockCall.mockClear();
    await generatePlan(runnerAnswers, true, [lifted(3), lifted(5)]);
    expect(Object.keys(sent()).sort()).toEqual(['answers', 'history', 'runWeek', 'weekStart']);
    // Nothing about how they felt, and no dates.
    expect(JSON.stringify((sent() as { history?: unknown }).history)).not.toMatch(/feel|good|2026/);
  });

  it('is left out for someone with nothing logged, so the request is what it always was', async () => {
    mockCall.mockResolvedValue(reply([lift(0), lift(2), lift(4)]));
    await generatePlan(lifter, true, []);
    expect(sent()).toEqual({ answers: lifter, weekStart: WEEK });
  });
});
