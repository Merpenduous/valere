import { describe, expect, it, jest } from '@jest/globals';

import { bringBackPlan, fitLines, fitWorkouts, keepWorkouts, noteForDays, planToKeep, sameWorkouts, savePlanChange, workoutsOf } from '../keep-plan';
import { missedDay } from '../missed';
import { buildRulePlan, replaceExercise, withRuleCardio } from '../plan';
import { hasRun, replaceRuns, runsOf, stripRuns } from '../run-plan';
import { defaultRunnerForm, newRunnerProfile } from '../runner-setup';
import type { OnboardingAnswers, PlanDay, WeeklyPlan, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));

const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
// Wednesday 18 November 2026.
const TODAY = new Date(2026, 10, 18, 9, 0);
const lifter: OnboardingAnswers = { goals: ['strength'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [], trainingDays: [0, 2, 4] };

const day = (dow: number, title: string, moves: string[]): PlanDay => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title,
  exercises: moves.map((name) => ({ name, sets: 3, reps: 10, startWeightLb: 20, cue: '' })),
});
const coach = (days: PlanDay[], rationale = 'Good work.'): WeeklyPlan => ({ weekStart: '2026-11-16', startedOn: new Date(2026, 9, 5).toISOString(), rationale, days, source: 'ai' });
const push = (d: number) => day(d, 'Push', ['Bench press', 'Shoulder press', 'Dip']);
const pull = (d: number) => day(d, 'Pull', ['Row', 'Pulldown', 'Curl']);
const legs = (d: number) => day(d, 'Legs', ['Squat', 'Leg curl', 'Calf raise']);
const week = (days: PlanDay[]) => days.map((d) => `${NAMES[d.dayOfWeek]} ${d.title}`).join(', ');

describe('fitWorkouts', () => {
  const ppl = coach([push(0), pull(2), legs(4)]);

  it('keeps the workouts on the days that were picked again when there are fewer days', () => {
    const fit = fitWorkouts(ppl, [0, 4]);
    expect(week(fit.days)).toBe('Mon Push, Fri Legs');
    expect(fitLines(fit)).toEqual(['Monday and Friday stay as they are.', 'Wednesday’s Pull comes off your plan.']);
  });

  it('moves a workout to a free day rather than dropping it', () => {
    const fit = fitWorkouts(ppl, [0, 3]);
    expect(week(fit.days)).toBe('Mon Push, Thu Pull');
    expect(fitLines(fit)).toEqual(['Monday stays as it is.', 'Wednesday’s Pull moves to Thursday.', 'Friday’s Legs comes off your plan.']);
  });

  it('drops a workout that is in the week twice before one that is there once', () => {
    const plan = buildRulePlan(lifter, TODAY);
    expect(week(plan.days)).toBe('Mon Full body A, Wed Full body B, Fri Full body A');
    const fit = fitWorkouts(plan, [0, 4]);
    expect(week(fit.days)).toBe('Mon Full body A, Fri Full body B');
    expect(fitLines(fit)).toEqual(['Monday stays as it is.', 'Wednesday’s Full body B moves to Friday.', 'Friday’s Full body A comes off your plan.']);
  });

  it('keeps every workout and repeats the one the week has least of when there are more days', () => {
    const plan = buildRulePlan(lifter, TODAY);
    const fit = fitWorkouts(plan, [0, 2, 4, 5]);
    expect(week(fit.days)).toBe('Mon Full body A, Wed Full body B, Fri Full body A, Sat Full body B');
    expect(fitLines(fit)).toEqual(['Monday, Wednesday and Friday stay as they are.', 'Saturday does Wednesday’s Full body B again.']);
    expect(fit.days[3].exercises).toEqual(plan.days[1].exercises);
  });

  it('spreads the repeats out', () => {
    const fit = fitWorkouts(coach([push(0), pull(3)]), [0, 1, 3, 4]);
    expect(week(fit.days)).toBe('Mon Push, Tue Pull, Thu Pull, Fri Push');
  });

  it('does not take two days that only share a name for the same workout', () => {
    const plan = coach([day(0, 'Full body', ['Squat', 'Row']), day(2, 'Full body', ['Deadlift', 'Press']), day(4, 'Full body', ['Lunge', 'Curl'])]);
    const fit = fitWorkouts(plan, [0, 4]);
    expect(fit.days.map((d) => d.exercises[0].name)).toEqual(['Squat', 'Lunge']);
  });

  it('for every plan size and every set of days: one workout a day, right ids, nothing invented, nothing lost without saying so', () => {
    const all = [push(0), pull(1), legs(2), push(3), pull(5)];
    const sets: number[][] = [];
    for (let m = 1; m < 128; m++) sets.push([0, 1, 2, 3, 4, 5, 6].filter((d) => m & (1 << d)));
    for (let n = 1; n <= all.length; n++) {
      const plan = coach(all.slice(0, n));
      const before = JSON.stringify(plan);
      for (const picks of sets) {
        const fit = fitWorkouts(plan, picks);
        expect(fit.days.map((d) => d.dayOfWeek)).toEqual(picks);
        expect(fit.days.map((d) => d.id)).toEqual(picks.map((d) => `day-${d}`));
        const known = new Set(plan.days.map((d) => JSON.stringify(d.exercises)));
        expect(fit.days.every((d) => known.has(JSON.stringify(d.exercises)))).toBe(true);
        expect(fit.stay.length + fit.moved.length + fit.off.length).toBe(n);
        expect(fit.stay.length + fit.moved.length + fit.repeats.length).toBe(picks.length);
        expect(fit.off.length).toBe(Math.max(0, n - picks.length));
      }
      expect(JSON.stringify(plan)).toBe(before);
    }
  });
});

describe('keepWorkouts', () => {
  it('changes only the days when the number is the same, as before', () => {
    const plan = buildRulePlan(lifter, TODAY);
    const out = keepWorkouts(plan, lifter, [1, 3, 5], TODAY, []);
    expect(week(out.plan.days)).toBe('Tue Full body A, Thu Full body B, Sat Full body A');
    expect(out.plan.startedOn).toBe(plan.startedOn);
    expect(out.answers).toEqual({ ...lifter, trainingDays: [1, 3, 5] });
  });

  it('keeps swapped exercises and puts the count in the note right', () => {
    const plan = buildRulePlan(lifter, TODAY);
    const mine = { name: 'Landmine press', sets: 4, reps: 8, startWeightLb: 35, cue: 'Mine.' };
    const out = keepWorkouts(replaceExercise(plan, 'day-0', 1, mine), lifter, [0, 2, 4, 6], TODAY, []);
    expect(out.plan.days.find((d) => d.dayOfWeek === 0)?.exercises[1]).toEqual(mine);
    expect(out.answers).toEqual({ ...lifter, daysPerWeek: 4, trainingDays: [0, 2, 4, 6] });
    expect(out.plan.rationale).toMatch(/^4 full-body days, about 45 minutes each\./);
    expect(out.plan.source).toBe('rules');
  });

  it('never calls a day that was only just added missed', () => {
    const plan = { ...buildRulePlan({ ...lifter, daysPerWeek: 2, trainingDays: [2, 4] }, TODAY), startedOn: new Date(2026, 9, 5).toISOString() };
    const out = keepWorkouts(plan, lifter, [0, 2, 4], TODAY, []);
    expect(missedDay({ plan: out.plan, sessions: [], now: TODAY, answers: out.answers })).toBeNull();
  });

  it('places a runner’s runs round the new days and leaves a run done this week where it was', () => {
    const base = { ...lifter, goals: ['event'] as OnboardingAnswers['goals'] };
    const answers: OnboardingAnswers = { ...base, runner: newRunnerProfile({ ...defaultRunnerForm(base), goal: '5k', ability: 'run_30min', runsPerWeek: 3 }, new Date(2026, 10, 16, 8), base) };
    const monday = new Date(2026, 10, 16, 8);
    const plan = replaceRuns(buildRulePlan(answers, monday), answers, monday, []).plan;
    const first = plan.days.find(hasRun)!;
    const run = first.cardio!.find((c) => c.run)!;
    const at = new Date(2026, 10, 16 + first.dayOfWeek, 7);
    const session: WorkoutSession = {
      id: 's', userId: 'u', loggedBy: 'u', planDayId: first.id, title: 'Run', startedAt: at.toISOString(), finishedAt: at.toISOString(), sets: [],
      cardio: [{ machine: 'outdoor', durationSec: run.minutes * 60, run: { kind: run.run!.kind, source: 'timer', plannedMinutes: run.minutes } }],
    };
    const now = new Date(2026, 10, 16 + first.dayOfWeek, 12);
    const out = keepWorkouts(plan, answers, [0, 4], now, [session]);
    expect(week(workoutsOf(out.plan))).toBe('Mon Full body A, Fri Full body B');
    expect(out.plan.days.find((d) => d.dayOfWeek === first.dayOfWeek && hasRun(d))).toBeTruthy();
    expect(runsOf(out.plan).length).toBeGreaterThan(0);
    expect(out.answers.runner).toEqual(answers.runner);
  });
});

describe('noteForDays', () => {
  it('drops what the coach said about days and counts, and says it once however often it is done', () => {
    const note = 'Three full-body days suit a beginner. Monday is your heavy day. Squats come first because they do the most. You train 3 days a week.';
    const once = noteForDays({ rationale: note, source: 'ai' }, 4);
    expect(once).toBe('These are your own workouts, on 4 days a week. Squats come first because they do the most.');
    expect(noteForDays({ rationale: once, source: 'ai' }, 2)).toBe('These are your own workouts, on 2 days a week. Squats come first because they do the most.');
  });
});

describe('keeping a plan and using it again', () => {
  const base: OnboardingAnswers = { ...lifter, goals: ['event'] };
  const runner: OnboardingAnswers = { ...base, runner: newRunnerProfile({ ...defaultRunnerForm(base), goal: '5k', ability: 'run_30min', runsPerWeek: 3 }, TODAY, base) };

  it('brings every workout back as it was, on its own days', () => {
    const plan = replaceExercise(buildRulePlan(lifter, TODAY), 'day-2', 0, { name: 'Hack squat', sets: 5, reps: 5, startWeightLb: 90, cue: '' });
    const later = new Date(2027, 1, 10, 9);
    const out = bringBackPlan(planToKeep(plan), { ...lifter, daysPerWeek: 2, trainingDays: [1, 3], blackoutDays: [6] }, [0, 2, 4], later, []);
    expect(out.plan.days).toEqual(plan.days);
    expect(out.plan.rationale).toBe(plan.rationale);
    expect(out.plan.weekStart).toBe('2027-02-08');
    expect(out.plan.startedOn).toBe(later.toISOString());
    expect(out.answers).toEqual({ ...lifter, daysPerWeek: 3, trainingDays: [0, 2, 4], blackoutDays: [6] });
    expect(sameWorkouts(out.plan, plan)).toBe(true);
  });

  it('can go on the days someone trains now instead', () => {
    const plan = buildRulePlan(lifter, TODAY);
    expect(week(bringBackPlan(plan, lifter, [1, 3, 5], TODAY, []).plan.days)).toBe('Tue Full body A, Thu Full body B, Sat Full body A');
    expect(week(bringBackPlan(plan, lifter, [1, 3], TODAY, []).plan.days)).toBe('Tue Full body A, Thu Full body B');
  });

  it('is kept without the week’s runs, and gets this week’s runs when it is used', () => {
    const plan = replaceRuns(buildRulePlan(runner, TODAY), runner, TODAY, []).plan;
    const kept = planToKeep(plan);
    expect(runsOf(kept)).toEqual([]);
    expect(kept.days).toEqual(stripRuns(plan).days);
    const later = new Date(2026, 10, 23, 9);
    const out = bringBackPlan(kept, runner, [0, 2, 4], later, []);
    expect(workoutsOf(out.plan).map((d) => d.exercises)).toEqual(workoutsOf(plan).map((d) => d.exercises));
    expect(runsOf(out.plan)).toEqual(runsOf(replaceRuns(kept, runner, later, []).plan));
    expect(runsOf(out.plan).length).toBe(3);
  });

  it('puts a plan with a cardio finisher back without it for a runner, and with it for everyone else', () => {
    const plan = withRuleCardio(buildRulePlan(base, TODAY), base);
    expect(bringBackPlan(plan, base, [0, 2, 4], TODAY, []).plan.days).toEqual(plan.days);
    const out = bringBackPlan(plan, runner, [0, 2, 4], TODAY, []).plan;
    expect(out.days.every((d) => (d.cardio ?? []).every((c) => c.run))).toBe(true);
  });

  it('does not repeat an old week’s run days in the coach’s note', () => {
    const ai: WeeklyPlan = { ...coach([push(0), pull(2), legs(4)], 'Heavy moves come first.') };
    const placed = replaceRuns(ai, runner, TODAY, []).plan;
    expect(placed.rationale).toMatch(/Your runs this week are on/);
    expect(planToKeep(placed).rationale).toBe('Heavy moves come first.');
  });
});

describe('savePlanChange', () => {
  const next = { answers: { ...lifter, daysPerWeek: 4 as const }, plan: coach([push(0)]) };

  it('puts the old answers back when the plan can’t be saved', async () => {
    const saved: OnboardingAnswers[] = [];
    const store = { saveProfile: async (_: string, a: OnboardingAnswers) => void saved.push(a), savePlan: async () => { throw new Error('offline'); } };
    await expect(savePlanChange(store, { displayName: 'Sam', answers: lifter }, next)).rejects.toThrow('offline');
    expect(saved).toEqual([next.answers, lifter]);
  });
});
