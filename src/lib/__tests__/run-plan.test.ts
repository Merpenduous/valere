import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { formFromPlan } from '../cardio';
import { groupCardioFromPlan } from '../group-log';
import { buildRulePlan, isValidPlan, moveDays, ruleCardio, scheduleDays, todaysDay, withRuleCardio, withSchedule } from '../plan';
import { generatePlan } from '../plan-service';
import {
  allFullBodyDays,
  dayParts,
  ensureRunWeek,
  placementNote,
  replaceRuns,
  RUN_SCREEN,
  runCardio,
  runRoute,
  runRowLabel,
  runsOf,
  runsReplaceCardio,
  runWeekNote,
  stripRuns,
  weekParts,
  withRuns,
} from '../run-plan';
import { isHardRun, planRunWeek, plannedMinutes } from '../run-program';
import { LocalStore } from '../store';
import type { CardioEntry, Effort, OnboardingAnswers, PlanDay, PlanRun, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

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
jest.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: {} }) }));
// No backend, as in demo mode: plans come from the built-in rules.
jest.mock('../firebase', () => ({ firebase: null, backendConfigured: false }));

// Monday 16 November 2026 is the first week of the program; the Monday after is "this week".
const WEEK1 = new Date(2026, 10, 16, 9, 0);
const WEEK2 = new Date(2026, 10, 23, 9, 0);

const runner: RunnerProfile = {
  goal: 'first_5k',
  ability: 'none',
  runsPerWeek: 3,
  surface: 'outdoor',
  startedOn: '2026-11-16',
  step: 0,
  stepWeek: '2026-11-16',
};
const lifter: OnboardingAnswers = { goals: ['health'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
const answers: OnboardingAnswers = { ...lifter, runner };
/** A 10K runner far enough in to have a tempo run and a long run. */
const racer: RunnerProfile = { goal: '10k', ability: 'run_30min', runsPerWeek: 4, surface: 'treadmill', startedOn: '2026-10-05', step: 5, stepWeek: '2026-11-16', longRunDay: 5 };

const lifts = (a: OnboardingAnswers, today = WEEK1) => buildRulePlan(withSchedule(a), today);
const liftDays = (plan: WeeklyPlan) => plan.days.filter((d) => d.exercises.length > 0);
const runDays = (plan: WeeklyPlan) => plan.days.filter((d) => (d.cardio ?? []).some((c) => c.run));
const plainCardio = (plan: WeeklyPlan) => plan.days.flatMap((d) => (d.cardio ?? []).filter((c) => !c.run));
const hardDays = (plan: WeeklyPlan) => plan.days.filter((d) => (d.cardio ?? []).some((c) => c.run && isHardRun(c.run.kind))).map((d) => d.dayOfWeek);

describe('withRuns', () => {
  it('puts every run of the week on the plan, on lifting days or on days of its own', () => {
    const runs = planRunWeek(runner, answers, WEEK1).runs;
    const base = lifts(answers);
    const { plan, unplaced, compromises } = withRuns(base, runs, answers);
    expect(runs).toHaveLength(3);
    expect(runsOf(plan)).toHaveLength(3);
    expect(unplaced).toEqual([]);
    expect(compromises).toEqual([]);
    // The lifts are exactly as they were.
    expect(liftDays(plan).map((d) => [d.id, d.title, d.exercises])).toEqual(base.days.map((d) => [d.id, d.title, d.exercises]));
    // Days stay in week order with one entry each, which Today relies on.
    const dows = plan.days.map((d) => d.dayOfWeek);
    expect(dows).toEqual([...dows].sort((a, b) => a - b));
    expect(new Set(dows).size).toBe(dows.length);
    expect(plan.days.every((d) => d.id === `day-${d.dayOfWeek}`)).toBe(true);
    expect(isValidPlan(plan)).toBe(true);
    expect(plan.weekStart).toBe(base.weekStart);
    expect(plan.rationale).toBe(base.rationale);
  });

  it('makes a run-only day with the run as its cardio', () => {
    const { plan } = withRuns(lifts(answers), planRunWeek(runner, answers, WEEK1).runs, answers);
    const only = plan.days.filter((d) => d.exercises.length === 0);
    expect(only.length).toBeGreaterThan(0);
    for (const d of only) {
      expect(d.cardio).toHaveLength(1);
      const c = d.cardio![0];
      expect(c).toMatchObject({ machine: 'outdoor', name: 'Run and walk', inclinePct: null, minutes: plannedMinutes(c.run!) });
      expect(c.cue.length).toBeGreaterThan(10);
      expect(d.title).toBe('Run and walk');
      expect(Object.values(c).some((v) => v === undefined)).toBe(false);
    }
  });

  it('adds a run to the cardio of a lifting day it lands on', () => {
    // Lifting five days and every other day blacked out: the runs have to share.
    const busy: OnboardingAnswers = { ...answers, daysPerWeek: 5, blackoutDays: [5, 6] };
    const base = lifts(busy);
    const { plan, unplaced } = withRuns(base, planRunWeek(runner, busy, WEEK1).runs, busy);
    expect(unplaced).toEqual([]);
    expect(plan.days).toHaveLength(5);
    expect(runDays(plan)).toHaveLength(3);
    expect(plan.days.map((d) => d.exercises)).toEqual(base.days.map((d) => d.exercises));
    expect(runDays(plan).every((d) => d.exercises.length > 0 && d.cardio!.length === 1)).toBe(true);
  });

  it('uses the treadmill for someone who runs indoors', () => {
    const indoor = { ...answers, runner: racer };
    const { plan } = withRuns(lifts(indoor), planRunWeek(racer, indoor, WEEK1).runs, indoor);
    expect(runsOf(plan)).toHaveLength(4);
    expect(plan.days.flatMap((d) => d.cardio ?? []).every((c) => c.machine === 'treadmill')).toBe(true);
    expect(runsOf(plan).some((r) => r.kind === 'long')).toBe(true);
    // The long run is on the day the runner picked.
    expect(plan.days.find((d) => d.dayOfWeek === 5)?.cardio?.[0].run?.kind).toBe('long');
  });

  it('never puts a run on a blacked-out day', () => {
    for (const blackoutDays of [[5, 6], [0, 2, 4], [1, 3, 5, 6], [0, 1, 2, 3]]) {
      for (const who of [runner, racer]) {
        const a = { ...answers, blackoutDays, runner: who };
        const { plan, unplaced } = withRuns(lifts(a), planRunWeek(who, a, WEEK1).runs, a);
        expect(plan.days.map((d) => d.dayOfWeek).filter((d) => blackoutDays.includes(d))).toEqual([]);
        expect(runsOf(plan).length + unplaced.length).toBe(who.runsPerWeek);
      }
    }
  });

  it('keeps a blacked-out race weekday closed in weeks without the race', () => {
    // Race on a Sunday months away; Sundays are blacked out.
    const dated: RunnerProfile = { ...racer, raceDate: '2027-03-14' };
    const a = { ...answers, blackoutDays: [6], runner: dated };
    const week = planRunWeek(dated, a, WEEK1).runs;
    expect(week.some((r) => r.kind === 'race')).toBe(false);
    expect(withRuns(lifts(a), week, a).plan.days.map((d) => d.dayOfWeek)).not.toContain(6);
  });

  it('keeps the long run at least 4 days before a race early the next week, and says why it moved', () => {
    // Half marathon on Monday 23 November; the long run is normally on Sunday.
    const half: RunnerProfile = { goal: 'half', ability: 'run_60min', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-09-07', step: 9, stepWeek: '2026-11-16', longRunDay: 6, raceDate: '2026-11-23' };
    const a = { ...lifter, runner: half };
    const res = replaceRuns(lifts(a), a, WEEK1, []);
    const long = res.plan.days.find((d) => (d.cardio ?? []).some((c) => c.run?.kind === 'long'))!;
    expect(long.dayOfWeek).toBeLessThanOrEqual(3);
    expect(res.compromises).toContain('long_run_before_race');
    expect(placementNote(res)).toMatch(/at least 4 days between it and race day/);
    // Nothing is planned for the day before the race.
    expect(res.plan.days.filter((d) => (d.cardio ?? []).some((c) => c.run)).map((d) => d.dayOfWeek)).not.toContain(6);
  });

  it('hands back runs it has no open day for, and says which rules gave way', () => {
    const tight = { ...answers, daysPerWeek: 2 as const, blackoutDays: [0, 1, 2, 3, 4], runner: racer };
    const runs = planRunWeek(racer, tight, WEEK1).runs;
    const res = withRuns(lifts(tight), runs, tight);
    expect(runsOf(res.plan)).toHaveLength(2);
    expect(res.unplaced).toHaveLength(2);
    // The runs kept are the ones that matter most; easy runs are the ones handed back.
    expect(res.unplaced.every((r) => !isHardRun(r.kind))).toBe(true);
    // The tempo run would have sat right next to the long run, so it is an easy run this week.
    expect(res.compromises).toEqual(expect.arrayContaining(['quality_made_easy']));
    expect(res.compromises).not.toContain('hard_runs_close');
    expect(runsOf(res.plan).filter((r) => isHardRun(r.kind)).map((r) => r.kind)).toEqual(['long']);
    const note = placementNote(res);
    expect(note).toMatch(/Left off this week: 2 easy runs\. There was no open day for them this week\./);
    expect(note).toMatch(/is an easy run this week/);
    // The starter plan lifts full body every time, so the screen leaves the leg-day line out and keeps the rest.
    expect(note).toMatch(/shares a day with leg work/);
    const shown = runWeekNote(res.plan, tight, WEEK1, []);
    expect(shown).toBe(placementNote(res, res.plan.days));
    expect(shown).toMatch(/Left off this week: 2 easy runs\./);
    expect(shown).toMatch(/is an easy run this week/);
    expect(shown).not.toMatch(/leg/);
  });

  it('says nothing when the week fits, and nothing for someone who does not run', () => {
    const res = withRuns(lifts(answers), planRunWeek(runner, answers, WEEK1).runs, answers);
    expect(placementNote(res)).toBeNull();
    expect(runWeekNote(res.plan, answers, WEEK1, [])).toBeNull();
    expect(runWeekNote(lifts(lifter), lifter, WEEK1, [])).toBeNull();
    expect(runWeekNote(lifts(lifter), null, WEEK1, [])).toBeNull();
    expect(placementNote({ unplaced: [], compromises: ['on_leg_day', 'no_rest_day'] })).toMatch(/no day without a run or a lift/);
    expect(placementNote({ unplaced: [], compromises: ['on_leg_day'] })).toMatch(/shares a day with leg work/);
  });

  describe('the leg-day line', () => {
    const ex = (...names: string[]) => ({ exercises: names.map((name) => ({ name })) });
    const full = ex('Goblet squat', 'Dumbbell bench press', 'Seated cable row', 'Plank');
    const legs = ex('Barbell back squat', 'Romanian deadlift', 'Leg curl', 'Calf raise', 'Plank');
    const upper = ex('Dumbbell bench press', 'Lat pulldown', 'Biceps curl');
    const LEG_LINES = ['after_leg_day', 'on_leg_day'] as const;

    it('knows a plan of full-body days from one with leg days of its own', () => {
      expect(allFullBodyDays([full, full, full])).toBe(true);
      // Days with no lifts (rest, or a run alone) do not count either way.
      expect(allFullBodyDays([full, ex(), full, {}])).toBe(true);
      expect(allFullBodyDays([legs, upper, legs, upper])).toBe(false);
      expect(allFullBodyDays([full, full, upper])).toBe(false);
      expect(allFullBodyDays([full, legs])).toBe(false);
      // Core and calf work on a leg day do not make it full body.
      expect(allFullBodyDays([legs])).toBe(false);
      expect(allFullBodyDays([ex('Bodyweight squat', 'Dead bug', 'Side plank')])).toBe(false);
      expect(allFullBodyDays([upper, upper])).toBe(false);
      // No lifting at all is not "all full body".
      expect(allFullBodyDays([])).toBe(false);
      expect(allFullBodyDays([ex(), {}])).toBe(false);
      expect(allFullBodyDays(null)).toBe(false);
      expect(allFullBodyDays(undefined)).toBe(false);
    });

    it('counts every starter plan as all full body', () => {
      for (const equipment of ['gym', 'dumbbells', 'bodyweight'] as const) {
        for (const daysPerWeek of [2, 3, 4, 5] as const) {
          for (const minutes of [30, 45, 60] as const) {
            const plan = lifts({ ...lifter, equipment, daysPerWeek, minutes });
            expect([equipment, daysPerWeek, minutes, allFullBodyDays(plan.days)]).toEqual([equipment, daysPerWeek, minutes, true]);
          }
        }
      }
    });

    it('is left out when every lifting day is full body, and only then', () => {
      for (const c of LEG_LINES) {
        expect(placementNote({ unplaced: [], compromises: [c] }, [full, full, full])).toBeNull();
        expect(placementNote({ unplaced: [], compromises: [c] }, [legs, upper, legs])).toMatch(/leg/);
        expect(placementNote({ unplaced: [], compromises: [c] }, [full, upper])).toMatch(/leg/);
        // Asked without the plan's days, it says everything, as it always did.
        expect(placementNote({ unplaced: [], compromises: [c] })).toMatch(/leg/);
        expect(placementNote({ unplaced: [], compromises: [c] }, null)).toMatch(/leg/);
        expect(placementNote({ unplaced: [], compromises: [c] }, [])).toMatch(/leg/);
      }
      expect(placementNote({ unplaced: [], compromises: [...LEG_LINES] }, [legs, upper])).toBe(placementNote({ unplaced: [], compromises: [...LEG_LINES] }));
    });

    it('takes nothing else out of the note', () => {
      const all = ['hard_runs_close', 'long_run_eased', 'quality_made_easy', 'long_run_day', 'long_run_day_gone', 'long_run_before_race', 'no_rest_day'] as const;
      const easy = planRunWeek(racer, answers, WEEK1).runs.filter((r) => r.kind === 'easy').slice(0, 1);
      const rest = { unplaced: easy, leftOff: 'no_open_day' as const, compromises: [...all] };
      expect(easy).toHaveLength(1);
      expect(placementNote({ ...rest, compromises: [...all, ...LEG_LINES] }, [full, full])).toBe(placementNote(rest));
      expect(placementNote(rest, [full, full])).toBe(placementNote(rest));
      expect(placementNote(rest)).toMatch(/^Left off this week: one easy run\./);
      expect(placementNote(rest)).toMatch(/no day without a run or a lift/);
    });

    it('does not show on the screen for a starter plan, whose runs still sit where they did', () => {
      const a: OnboardingAnswers = { ...lifter, runner: racer };
      const res = replaceRuns(lifts(a), a, WEEK1, []);
      // The rules gave something up beside a lifting day, and still say so in what they return.
      expect(res.compromises.some((c) => c === 'after_leg_day' || c === 'on_leg_day')).toBe(true);
      expect(placementNote(res)).toMatch(/leg/);
      expect(allFullBodyDays(res.plan.days)).toBe(true);
      expect(runWeekNote(res.plan, a, WEEK1, []) ?? '').not.toMatch(/leg/);
      // The same week with one lifting day turned into an upper-body day has a leg day of its own again.
      const first = liftDays(res.plan)[0].id;
      const split: WeeklyPlan = { ...res.plan, days: res.plan.days.map((d) => (d.id === first ? { ...d, exercises: d.exercises.filter((e) => !/squat|deadlift|bridge|lunge|step|thrust|leg/i.test(e.name)) } : d)) };
      expect(allFullBodyDays(split.days)).toBe(false);
      const again = replaceRuns(split, a, WEEK1, []);
      expect(runWeekNote(again.plan, a, WEEK1, [])).toBe(placementNote(again));
    });
  });

  it('leaves the cardio finisher off every day while someone follows the running program', () => {
    // These goals get a finisher on every day of the starter plan.
    expect(ruleCardio(answers)).not.toBeNull();
    const withFinisher = withRuleCardio(lifts(answers), answers);
    expect(plainCardio(withFinisher)).toHaveLength(3);
    for (const start of [lifts(answers), withFinisher]) {
      const { plan } = withRuns(start, planRunWeek(runner, answers, WEEK1).runs, answers);
      expect(plainCardio(plan)).toEqual([]);
      expect(runsOf(plan)).toHaveLength(3);
      expect(isValidPlan(plan)).toBe(true);
    }
  });

  it('leaves the runs as the only cardio: a ride from the AI coach comes off, and a day that was only the ride goes', () => {
    const ride: PlanDay = { id: 'day-6', dayOfWeek: 6, title: 'Easy ride', exercises: [], cardio: [{ machine: 'bike', name: 'Ride', minutes: 30, inclinePct: null, cue: 'Easy.' }] };
    const base = lifts(answers);
    const { plan } = withRuns({ ...base, days: [...base.days, ride] }, planRunWeek(runner, answers, WEEK1).runs, answers);
    expect(plainCardio(plan)).toEqual([]);
    expect(plan.days.some((d) => d.title === 'Easy ride')).toBe(false);
    expect(runsOf(plan)).toHaveLength(3);
  });

  it('replaces the runs already on the plan instead of adding to them', () => {
    const runs = planRunWeek(runner, answers, WEEK1).runs;
    const once = withRuns(lifts(answers), runs, answers).plan;
    const twice = withRuns(once, runs, answers).plan;
    expect(twice).toEqual(once);
    expect(stripRuns(once)).toEqual(lifts(answers));
    expect(stripRuns(lifts(answers))).toEqual(lifts(answers));
  });

  it('changes nothing for someone who does not run', () => {
    const runs = planRunWeek(runner, answers, WEEK1).runs;
    for (const a of [lifter, { ...lifter, runner: null }, { ...lifter, goals: ['strength' as const], blackoutDays: [2] }]) {
      const plan = withRuleCardio(lifts(a), a);
      const before = JSON.stringify(plan);
      expect(withRuns(plan, runs, a)).toEqual({ plan, unplaced: [], compromises: [] });
      expect(withRuns(plan, runs, a).plan).toBe(plan);
      expect(replaceRuns(plan, a, WEEK1, []).plan).toBe(plan);
      expect(replaceRuns(plan, null, WEEK1, []).plan).toBe(plan);
      expect(runsReplaceCardio(plan)).toBe(plan);
      expect(stripRuns(plan)).toBe(plan);
      expect(JSON.stringify(plan)).toBe(before);
    }
  });
});

describe('moving the lifting days of a plan with runs', () => {
  it('keeps every run and the same lifts, then places the runs around the new days', () => {
    const who = { ...answers, runner: racer };
    const start = replaceRuns(lifts(who), who, WEEK1, []).plan;
    expect(scheduleDays(start).map((d) => d.dayOfWeek)).toEqual([0, 2, 4]);
    const next = { ...who, trainingDays: [1, 3, 6] };
    const moved = moveDays(start, [1, 3, 6]);
    expect(runsOf(moved)).toHaveLength(4);
    const placed = replaceRuns(moved, next, WEEK1, []);
    expect(placed.unplaced).toEqual([]);
    expect(runsOf(placed.plan)).toHaveLength(4);
    expect(liftDays(placed.plan).map((d) => d.dayOfWeek)).toEqual([1, 3, 6]);
    expect(liftDays(placed.plan).map((d) => d.exercises)).toEqual(liftDays(start).map((d) => d.exercises));
    // One run a day.
    expect(placed.plan.days.every((d) => (d.cardio ?? []).filter((c) => c.run).length <= 1)).toBe(true);
    expect(new Set(placed.plan.days.map((d) => d.id)).size).toBe(placed.plan.days.length);
    // Edit days offers the lifting days only.
    expect(moveDays(start, [0, 1, 2, 3, 4, 5].slice(0, start.days.length))).toBe(start);
  });

  it('takes the AI coach’s cardio off every day of a runner’s plan, run day or not', () => {
    const finisher = { machine: 'bike' as const, name: 'Easy spin', minutes: 10, inclinePct: null, cue: 'Easy.' };
    const busy: OnboardingAnswers = { ...answers, daysPerWeek: 5, blackoutDays: [6] };
    const ai: WeeklyPlan = { ...lifts(busy), source: 'ai', days: lifts(busy).days.map((d) => ({ ...d, cardio: [finisher] })) };
    const placed = replaceRuns(ai, busy, WEEK1, []).plan;
    const out = runsReplaceCardio(placed);
    expect(runsOf(out)).toHaveLength(3);
    for (const d of out.days) {
      const ran = (d.cardio ?? []).some((c) => c.run);
      if (ran) expect(d.cardio).toHaveLength(1);
      else expect(d.cardio ?? []).toEqual([]);
    }
    expect(out.days.some((d) => d.exercises.length > 0 && (d.cardio ?? []).some((c) => c.run))).toBe(true);
  });
});

describe('generatePlan on the built-in rules', () => {
  // generatePlan reads the clock, and a week set out from Friday on leaves runs off on purpose. So the day is fixed here.
  beforeEach(() => {
    jest.useFakeTimers({ now: WEEK1 });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('gives a runner this week’s runs and no finisher', async () => {
    const plan = await generatePlan(answers, false);
    expect(plan.source).toBe('rules');
    expect(plan.weekStart).toBe('2026-11-16');
    expect(liftDays(plan)).toHaveLength(3);
    expect(runsOf(plan)).toHaveLength(3);
    expect(plainCardio(plan)).toEqual([]);
    expect(isValidPlan(plan)).toBe(true);
  });

  it('gives a runner a plan on every day of the week, at any hour, with the runs the days left have room for', async () => {
    // Lifts on Monday, Wednesday and Friday. From Friday on there is no room for all three runs without squeezing them in.
    const wanted = [3, 3, 3, 3, 2, 2, 1];
    for (let day = 0; day < 7; day++) {
      for (const [h, m] of [[0, 1], [9, 0], [23, 59]]) {
        const now = new Date(2026, 10, 16 + day, h, m);
        jest.setSystemTime(now);
        const plan = await generatePlan(answers, false);
        expect(isValidPlan(plan)).toBe(true);
        expect(plan.weekStart).toBe('2026-11-16');
        expect(liftDays(plan).map((d) => d.dayOfWeek)).toEqual([0, 2, 4]);
        expect(plainCardio(plan)).toEqual([]);
        expect(runsOf(plan)).toHaveLength(wanted[day]);
        // No run goes on a day that has passed,
        expect(runDays(plan).every((d) => d.dayOfWeek >= day)).toBe(true);
        // and a run that is left off is never dropped silently: the plan screen says which and why.
        const note = runWeekNote(plan, withSchedule(answers), now, []);
        if (wanted[day] === 3) expect(note).toBeNull();
        else expect(note).toMatch(/^Left off this week: (one run\/walk session|2 run\/walk sessions)\. The week was already part-way through/);
      }
    }
  });

  it('gives everyone else exactly the plan they got before', async () => {
    const sets: OnboardingAnswers[] = [
      lifter,
      { ...lifter, goals: ['strength'] },
      { ...lifter, goals: ['fat_loss'], minutes: 30, daysPerWeek: 4 },
      { ...lifter, trainingDays: [1, 3, 5], blackoutDays: [3], equipment: 'dumbbells' },
      { ...lifter, daysPerWeek: 5, blackoutDays: [0, 1, 2, 3], limitations: ['knees'] },
      { ...lifter, runner: null },
    ];
    for (const a of sets) {
      const before = withRuleCardio(buildRulePlan(withSchedule(a)), withSchedule(a));
      expect(JSON.stringify(await generatePlan(a, false))).toBe(JSON.stringify(before));
    }
  });
});

describe('what a run looks like on the plan', () => {
  it('labels the row and knows where Start run goes', () => {
    const run = planRunWeek(runner, answers, WEEK1).runs[0];
    const c = runCardio(run, 'outdoor');
    expect(runRowLabel(c)).toBe(`Outside · ${c.minutes} min · Week 1 of 12`);
    expect(runRowLabel(runCardio(run, 'treadmill'))).toMatch(/^Treadmill · /);
    expect(runRoute('day-2')).toEqual({ pathname: RUN_SCREEN, params: { day: 'day-2' } });
    expect(runRoute('day-2', 's1')).toEqual({ pathname: RUN_SCREEN, params: { day: 'day-2', session: 's1' } });
  });
});

// ---------- Ticking off the lifts and the run ----------

let nextId = 0;
function logged(day: Date, planDayId: string | null, opts: { sets?: number; run?: Effort | null; walk?: boolean; finished?: boolean } = {}): WorkoutSession {
  const startedAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 7, 0).toISOString();
  const cardio: CardioEntry[] = [];
  if (opts.run !== undefined) cardio.push({ machine: 'outdoor', durationSec: 1800, run: { kind: 'run_walk', source: 'manual', effort: opts.run } });
  if (opts.walk) cardio.push({ machine: 'outdoor', durationSec: 900 });
  return {
    id: `s${nextId++}`,
    userId: 'local',
    loggedBy: 'local',
    planDayId,
    title: 'Workout',
    startedAt,
    finishedAt: opts.finished === false ? null : startedAt,
    sets: Array.from({ length: opts.sets ?? 0 }, (_, i) => ({ exercise: 'Goblet squat', setIndex: i, weightLb: 20, reps: 10 })),
    cardio,
  };
}

describe('dayParts', () => {
  const run = planRunWeek(runner, answers, WEEK1).runs[0];
  const both: PlanDay = { ...lifts(answers).days[0], cardio: [runCardio(run, 'outdoor')] };
  const runOnly: PlanDay = { id: 'day-1', dayOfWeek: 1, title: 'Run and walk', exercises: [], cardio: [runCardio(run, 'outdoor')] };
  const liftOnly: PlanDay = lifts(answers).days[0];

  it('does not mark the run done when the lifts are finished, or the lifts when the run is', () => {
    expect(dayParts(both, [], WEEK1, { days: [both] })).toMatchObject({ lifts: false, run: false });
    expect(dayParts(both, [logged(WEEK1, both.id, { sets: 9 })], WEEK1, { days: [both] })).toMatchObject({ lifts: true, run: false });
    expect(dayParts(both, [logged(WEEK1, both.id, { run: 'right' })], WEEK1, { days: [both] })).toMatchObject({ lifts: false, run: true });
    expect(dayParts(both, [logged(WEEK1, both.id, { sets: 9, run: 'right' })], WEEK1, { days: [both] })).toMatchObject({ lifts: true, run: true });
    expect(dayParts(both, [logged(WEEK1, both.id, { sets: 9 }), logged(WEEK1, both.id, { run: null })], WEEK1, { days: [both] })).toMatchObject({ lifts: true, run: true });
  });

  it('needs a logged run, not just any cardio, and only counts this week, this day and finished workouts', () => {
    expect(dayParts(both, [logged(WEEK1, both.id, { sets: 9, walk: true })], WEEK1, { days: [both] }).run).toBe(false);
    expect(dayParts(both, [logged(WEEK1, both.id, { sets: 9, run: 'easy' })], WEEK2, { days: [both] })).toMatchObject({ lifts: false, run: false });
    // The lifts belong to the day they were logged for. The run is the week's run of that kind wherever it was started from:
    // the same rule the program moves on by, so a tick and the program never disagree.
    expect(dayParts(both, [logged(WEEK1, 'day-4', { sets: 9, run: 'easy' })], WEEK1, { days: [both] })).toMatchObject({ lifts: false, run: true });
    expect(dayParts(both, [logged(WEEK1, null, { run: 'easy' })], WEEK1, { days: [both] }).run).toBe(true);
    // One logged run ticks off one planned run, never two.
    const twoDays = { days: [both, runOnly] };
    const one = [logged(WEEK1, both.id, { run: 'easy' })];
    expect([dayParts(both, one, WEEK1, twoDays).run, dayParts(runOnly, one, WEEK1, twoDays).run]).toEqual([true, false]);
    expect(dayParts(both, [logged(WEEK1, both.id, { sets: 9, run: 'easy', finished: false })], WEEK1, { days: [both] })).toMatchObject({ lifts: false, run: false });
    expect(dayParts(both, [{ ...logged(WEEK1, both.id, { sets: 9 }), startedAt: 'not a date' }], WEEK1, { days: [both] }).lifts).toBe(false);
  });

  it('leaves out the part a day does not have', () => {
    expect(dayParts(runOnly, [logged(WEEK1, runOnly.id, { run: 'easy' })], WEEK1, { days: [runOnly] })).toMatchObject({ lifts: null, run: true });
    expect(dayParts(liftOnly, [logged(WEEK1, liftOnly.id, { sets: 9 })], WEEK1, { days: [liftOnly] })).toMatchObject({ lifts: true, run: null });
  });

  it('counts lifts and runs across the week', () => {
    const plan = replaceRuns(lifts(answers), answers, WEEK1, []).plan;
    expect(weekParts(plan, [], WEEK1)).toEqual({ done: 0, total: 6, started: 0 });
    const firstRun = runDays(plan)[0];
    const firstLift = liftDays(plan)[0];
    const done = [logged(WEEK1, firstRun.id, { run: 'easy' }), logged(WEEK1, firstLift.id, { sets: 9 }), logged(WEEK1, null, { walk: true })];
    expect(weekParts(plan, done, WEEK1).done).toBe(2);
    expect(weekParts(plan, done, WEEK2).done).toBe(0);
  });
});

// ---------- A new week ----------

describe('ensureRunWeek', () => {
  let store: LocalStore;
  let savePlan: ReturnType<typeof jest.spyOn>;
  let saveProfile: ReturnType<typeof jest.spyOn>;

  /** A runner's first week, saved the way onboarding would leave it. */
  async function seed(a: OnboardingAnswers = answers, sessions: WorkoutSession[] = []): Promise<WeeklyPlan> {
    const plan = replaceRuns(lifts(a), a, WEEK1, []).plan;
    await store.saveProfile('Sam', a);
    await store.savePlan(plan);
    for (const s of sessions) await store.saveSession(s);
    savePlan.mockClear();
    saveProfile.mockClear();
    return plan;
  }
  /** Every run of week one done, each feeling like `effort`. */
  const ranAll = (plan: WeeklyPlan, effort: Effort = 'right') => runDays(plan).map((d) => logged(new Date(2026, 10, 16 + d.dayOfWeek), d.id, { run: effort }));
  const stepNow = async () => (await store.getProfile())?.answers?.runner;

  beforeEach(() => {
    kept.clear();
    store = new LocalStore();
    savePlan = jest.spyOn(store, 'savePlan');
    saveProfile = jest.spyOn(store, 'saveProfile');
  });

  it('remembers last week’s last hard run, so no hard run lands the day after it across the week boundary', async () => {
    // Long run on Sunday in week one.
    const sunday: OnboardingAnswers = { ...lifter, runner: { ...racer, runsPerWeek: 3, surface: 'outdoor', longRunDay: 6 } };
    const first = await seed(sunday);
    expect(hardDays(first)).toContain(6);
    await ensureRunWeek(store, WEEK2);
    expect((await stepNow())?.prevHardDay).toBe(6);
    // The runner then moves the long run to Monday. This week it cannot go there: Sunday's long run was yesterday.
    const now = (await store.getProfile())!.answers!;
    const moved: OnboardingAnswers = { ...now, runner: { ...now.runner!, longRunDay: 0 } };
    const res = replaceRuns((await store.getPlan())!, moved, WEEK2, []);
    expect(hardDays(res.plan)).not.toContain(0);
    expect(res.compromises).toContain('long_run_day');
    // Without a hard Sunday behind it, Monday is fine.
    const fresh: OnboardingAnswers = { ...moved, runner: { ...moved.runner!, prevHardDay: null } };
    expect(hardDays(replaceRuns((await store.getPlan())!, fresh, WEEK2, []).plan)).toContain(0);
  });

  it('counts a run as done only when it went far enough, so three abandoned runs repeat the week', async () => {
    const first = await seed();
    for (const d of runDays(first)) {
      const s = logged(new Date(2026, 10, 16 + d.dayOfWeek), d.id, { run: 'easy' });
      await store.saveSession({ ...s, cardio: [{ machine: 'outdoor', durationSec: 60, run: { kind: 'run_walk', source: 'timer', stepsDone: 1, stepsTotal: 18 } }] });
    }
    await ensureRunWeek(store, WEEK2);
    expect(await stepNow()).toMatchObject({ step: 0, stepWeek: '2026-11-23' });
  });

  it('moves on once in a new week: next step, new runs, same lifts', async () => {
    const first = await seed();
    for (const s of ranAll(first)) await store.saveSession(s);
    const res = await ensureRunWeek(store, WEEK2);
    expect(res.changed).toBe(true);
    expect(await stepNow()).toMatchObject({ step: 1, stepWeek: '2026-11-23' });
    expect((await stepNow())?.lighter ?? false).toBe(false);
    const plan = (await store.getPlan())!;
    expect(plan).toEqual(res.plan);
    expect(plan.weekStart).toBe('2026-11-23');
    expect(runsOf(plan).map((r) => r.week)).toEqual([2, 2, 2]);
    expect(runsOf(plan)).toEqual(planRunWeek({ ...runner, step: 1, stepWeek: '2026-11-23' }, answers, WEEK2).runs);
    expect(runsOf(plan)).not.toEqual(runsOf(first));
    // Strength content is untouched: same days, same titles, same exercises.
    expect(liftDays(plan).map((d) => [d.id, d.dayOfWeek, d.title, d.exercises])).toEqual(liftDays(first).map((d) => [d.id, d.dayOfWeek, d.title, d.exercises]));
    expect(plan.rationale).toBe(first.rationale);
    expect(plan.source).toBe(first.source);
    // The rest of the profile is kept.
    expect((await store.getProfile())?.displayName).toBe('Sam');
    expect((await store.getProfile())?.answers).toMatchObject(lifter);
    expect(savePlan).toHaveBeenCalledTimes(1);
    expect(saveProfile).toHaveBeenCalledTimes(1);
  });

  it('saves nothing the second time in the same week', async () => {
    const first = await seed();
    for (const s of ranAll(first)) await store.saveSession(s);
    await ensureRunWeek(store, WEEK2);
    const after = [kept.get('valere.plan'), kept.get('valere.profile')];
    savePlan.mockClear();
    saveProfile.mockClear();
    for (const day of [WEEK2, new Date(2026, 10, 25, 20, 0), new Date(2026, 10, 29, 23, 59)]) {
      const again = await ensureRunWeek(store, day);
      expect(again.changed).toBe(false);
      expect(again.plan).toEqual(JSON.parse(after[0]!));
    }
    expect(savePlan).not.toHaveBeenCalled();
    expect(saveProfile).not.toHaveBeenCalled();
    expect([kept.get('valere.plan'), kept.get('valere.profile')]).toEqual(after);
  });

  it('does nothing in the week the plan was made for', async () => {
    await seed();
    expect((await ensureRunWeek(store, new Date(2026, 10, 19))).changed).toBe(false);
    expect(savePlan).not.toHaveBeenCalled();
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('two calls at once do the work once', async () => {
    const first = await seed();
    for (const s of ranAll(first)) await store.saveSession(s);
    const [a, b] = await Promise.all([ensureRunWeek(store, WEEK2), ensureRunWeek(store, WEEK2)]);
    expect(a).toBe(b);
    expect(savePlan).toHaveBeenCalledTimes(1);
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect((await stepNow())?.step).toBe(1);
  });

  it('repeats the week when no runs were logged', async () => {
    const first = await seed();
    const res = await ensureRunWeek(store, WEEK2);
    expect(res.changed).toBe(true);
    expect(await stepNow()).toMatchObject({ step: 0, stepWeek: '2026-11-23' });
    expect(runsOf(res.plan!).map((r) => r.blocks)).toEqual(runsOf(first).map((r) => r.blocks));
    expect(res.plan!.weekStart).toBe('2026-11-23');
  });

  it('repeats the week lighter when two runs felt hard', async () => {
    const first = await seed();
    for (const s of ranAll(first, 'hard')) await store.saveSession(s);
    await ensureRunWeek(store, WEEK2);
    expect(await stepNow()).toMatchObject({ step: 0, lighter: true });
    const plan = (await store.getPlan())!;
    const minutes = (p: WeeklyPlan) => runsOf(p).reduce((sum, r) => sum + plannedMinutes(r), 0);
    expect(minutes(plan)).toBeLessThan(minutes(first));
  });

  it('steps back after weeks away', async () => {
    const far: RunnerProfile = { ...runner, step: 5, stepWeek: '2026-11-16' };
    await seed({ ...answers, runner: far });
    // Three weeks on with nothing logged.
    await ensureRunWeek(store, new Date(2026, 11, 7, 9, 0));
    expect(await stepNow()).toMatchObject({ step: 3, stepWeek: '2026-12-07' });
    expect((await store.getPlan())?.weekStart).toBe('2026-12-07');
  });

  it('uses what the screen already loaded instead of reading again', async () => {
    const first = await seed();
    const sessions = ranAll(first);
    const getPlan = jest.spyOn(store, 'getPlan');
    const res = await ensureRunWeek(store, WEEK2, { profile: await store.getProfile(), plan: first, sessions });
    expect(getPlan).not.toHaveBeenCalled();
    expect(res.changed).toBe(true);
    expect(res.profile?.answers?.runner?.step).toBe(1);
  });

  it('rebuilds a stale plan without moving the program on twice', async () => {
    // The profile was saved last time but the plan was not.
    const first = await seed({ ...answers, runner: { ...runner, step: 1, stepWeek: '2026-11-23' } });
    await store.savePlan({ ...first, weekStart: '2026-11-16' });
    savePlan.mockClear();
    const res = await ensureRunWeek(store, WEEK2);
    expect(res.changed).toBe(true);
    expect(saveProfile).not.toHaveBeenCalled();
    expect((await stepNow())?.step).toBe(1);
    expect(res.plan?.weekStart).toBe('2026-11-23');
  });

  it('is a no-op without a running profile, a profile or a plan', async () => {
    // Nothing saved at all.
    expect(await ensureRunWeek(store, WEEK2)).toEqual({ changed: false, profile: null, plan: null });
    // A lifter with an old plan: the plan is not rolled over.
    const old = withRuleCardio(lifts(lifter), lifter);
    await store.saveProfile('Sam', lifter);
    await store.savePlan(old);
    await store.saveSession(logged(WEEK1, 'day-0', { sets: 9 }));
    savePlan.mockClear();
    saveProfile.mockClear();
    const before = [kept.get('valere.plan'), kept.get('valere.profile')];
    const res = await ensureRunWeek(store, WEEK2);
    expect(res.changed).toBe(false);
    expect(res.plan).toBeNull();
    expect([kept.get('valere.plan'), kept.get('valere.profile')]).toEqual(before);
    // A runner with no plan yet.
    kept.delete('valere.plan');
    await store.saveProfile('Sam', answers);
    saveProfile.mockClear();
    expect((await ensureRunWeek(store, WEEK2)).changed).toBe(false);
    expect(savePlan).not.toHaveBeenCalled();
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('keeps Today pointing at a real day after the roll', async () => {
    await seed();
    const res = await ensureRunWeek(store, WEEK2);
    expect(todaysDay(res.plan!, WEEK2)?.day).toBeDefined();
    expect(isValidPlan(res.plan)).toBe(true);
  });
});

// ---------- Partners ----------

describe('partner logging with a run on the plan', () => {
  const run: PlanRun = planRunWeek(runner, answers, WEEK1).runs[0];
  const planned = runCardio(run, 'outdoor');
  const people = [
    { userId: 'me', name: 'You' },
    { userId: 'ben', name: 'Ben' },
  ];

  it('prefills plain cardio for everyone, the phone owner included', () => {
    // On your own the planned run is logged as a run.
    expect(formFromPlan(planned).run).toMatchObject({ kind: 'run_walk', source: 'manual' });
    const forms = groupCardioFromPlan(planned, people);
    expect(Object.keys(forms)).toEqual(['me', 'ben']);
    for (const p of people) {
      expect(forms[p.userId]).toEqual({ machine: 'outdoor', time: String(planned.minutes), values: {} });
      expect('run' in forms[p.userId]).toBe(false);
    }
  });

  it('prefills ordinary cardio as it always did', () => {
    const walk = { machine: 'treadmill' as const, name: 'Incline walk', minutes: 12, inclinePct: 6, cue: '' };
    expect(groupCardioFromPlan(walk, people).ben).toEqual(formFromPlan(walk));
  });
});
