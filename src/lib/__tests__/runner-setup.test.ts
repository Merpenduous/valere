import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { buildRulePlan, ruleCardio, withRuleCardio } from '../plan';
import { generatePlan } from '../plan-service';
import { cleanRunnerProfile } from '../run';
import { ensureRunWeek, hasRun, replaceRuns, runsOf } from '../run-plan';
import { goalAvailable, longestRunBeforeRace, planRunWeek, programWeeks } from '../run-program';
import {
  defaultRunnerForm,
  editRunnerProfile,
  formFromRunner,
  newRunnerProfile,
  parseRaceDate,
  restartsProgram,
  type RunnerForm,
  runnerPlan,
  runnerSummary,
  runnerWarnings,
  runnerWeekLabel,
  saveRunner,
  stopRunner,
  stopRunnerPlan,
  validateRunnerForm,
} from '../runner-setup';
import { LocalStore } from '../store';
import type { OnboardingAnswers, Profile, RunAbility, RunGoal, RunnerProfile, WeeklyPlan, WorkoutSession, PlanRun } from '../types';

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

// Wednesday 18 November 2026. Its Monday is the 16th.
const TODAY = new Date(2026, 10, 18, 9, 0);
const MONDAY = '2026-11-16';
const NEXT_WEEK = new Date(2026, 10, 25, 9, 0);

const GOALS: RunGoal[] = ['first_5k', '5k', '10k', 'half'];
const ABILITIES: RunAbility[] = ['none', 'run_5min', 'run_15min', 'run_30min', 'run_60min'];

const form: RunnerForm = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, longRunDay: 5, raceDate: '', surface: 'outdoor' };
const lifter: OnboardingAnswers = { goals: ['health'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };

describe('newRunnerProfile', () => {
  it('starts this week at step 0 with the form’s choices', () => {
    expect(newRunnerProfile(form, TODAY)).toEqual({
      goal: 'first_5k',
      ability: 'none',
      runsPerWeek: 3,
      longRunDay: 5,
      surface: 'outdoor',
      startedOn: MONDAY,
      step: 0,
      stepWeek: MONDAY,
      slow: false,
      quality: 'all',
    });
  });

  it('fixes the pace and the harder sessions from the person’s age and limitations when the program starts', () => {
    const pace = (mods: Partial<OnboardingAnswers>) => {
      const r = newRunnerProfile(form, TODAY, { ...lifter, ...mods });
      return [r.slow, r.quality];
    };
    expect(pace({})).toEqual([false, 'all']);
    expect(pace({ limitations: ['knees'] })).toEqual([true, 'tempo']);
    expect(pace({ birthYear: TODAY.getFullYear() - 60 })).toEqual([true, 'tempo']);
    expect(pace({ birthYear: TODAY.getFullYear() - 14 })).toEqual([true, 'none']);
  });

  it('builds a profile the cleaner keeps as it is, for every goal and ability the screen allows', () => {
    let allowed = 0;
    for (const goal of GOALS) {
      for (const ability of ABILITIES) {
        const f: RunnerForm = { ...form, goal, ability, runsPerWeek: 4, runDays: [5, 1, 3, 1], raceDate: '2027-03-14', surface: 'treadmill' };
        if (validateRunnerForm(f, lifter, TODAY).length) continue;
        allowed++;
        const runner = newRunnerProfile(f, TODAY);
        expect(cleanRunnerProfile(runner, TODAY)).toEqual(runner);
        expect(runner).toMatchObject({ goal, ability, runsPerWeek: 4, runDays: [1, 3, 5], raceDate: '2027-03-14', surface: 'treadmill', step: 0, startedOn: MONDAY, stepWeek: MONDAY });
        // The program can plan its first week from it.
        const week = planRunWeek(runner, lifter, TODAY);
        expect(week.week).toBe(1);
        expect(week.runs.length).toBeGreaterThanOrEqual(3);
      }
    }
    // Everything but a half marathon for the three abilities short of 30 minutes.
    expect(allowed).toBe(GOALS.length * ABILITIES.length - 3);
  });

  it('leaves off a race date that can’t be used, and saves no empty fields', () => {
    const runner = newRunnerProfile({ ...form, raceDate: 'soon' }, TODAY);
    expect('raceDate' in runner).toBe(false);
    expect('runDays' in runner).toBe(false);
    expect(Object.values(runner).every((v) => v !== undefined && v !== null)).toBe(true);
  });

  it('reads the date typed the American way', () => {
    expect(newRunnerProfile({ ...form, raceDate: '3/14/2027' }, TODAY).raceDate).toBe('2027-03-14');
  });
});

describe('validateRunnerForm', () => {
  it('passes the default form', () => {
    expect(validateRunnerForm(defaultRunnerForm(lifter), lifter, TODAY)).toEqual([]);
  });

  it('keeps the half marathon for people who can run 30 minutes, and suggests another goal', () => {
    for (const ability of ABILITIES) {
      const issues = validateRunnerForm({ ...form, goal: 'half', ability }, lifter, TODAY);
      expect(issues.length === 0).toBe(goalAvailable('half', ability));
      if (!issues.length) continue;
      expect(issues[0].field).toBe('goal');
      expect(issues[0].message).toMatch(/30 minutes of running without stopping/);
      expect(issues[0].suggest).toBe(ability === 'run_15min' ? '10k' : 'first_5k');
      // The suggestion is itself allowed.
      expect(validateRunnerForm({ ...form, goal: issues[0].suggest!, ability }, lifter, TODAY)).toEqual([]);
    }
  });

  it('checks the race date', () => {
    const bad = (raceDate: string) => validateRunnerForm({ ...form, raceDate }, lifter, TODAY).filter((i) => i.field === 'raceDate');
    expect(bad('')).toEqual([]);
    expect(bad('  ')).toEqual([]);
    expect(bad('2026-11-19')).toEqual([]); // tomorrow
    expect(bad('2028-05-18')).toEqual([]); // 18 months to the day
    expect(bad('2026-11-17')[0].message).toMatch(/after today/); // yesterday
    expect(bad('2020-01-01')[0].message).toMatch(/after today/);
    expect(bad('2026-11-18')[0].message).toMatch(/after today/); // today
    expect(bad('2028-05-19')[0].message).toMatch(/more than 18 months/);
    expect(bad('2035-01-01')[0].message).toMatch(/more than 18 months/);
    for (const text of ['next spring', '2027-02-30', '2027-13-01', '14/3/2027', '2027/03/14', '20270314']) {
      expect(bad(text)[0].message).toMatch(/like 2027-03-14/);
    }
  });

  it('parses a race date', () => {
    expect(parseRaceDate('2027-03-14', TODAY)).toEqual({ date: '2027-03-14', error: null });
    expect(parseRaceDate(' 2027-3-4 ', TODAY)).toEqual({ date: '2027-03-04', error: null });
    expect(parseRaceDate(null, TODAY)).toEqual({ date: null, error: null });
    expect(parseRaceDate('2026-11-18', TODAY).date).toBeNull();
  });

  it('lets a race date that is already saved stand, even once it has passed', () => {
    const existing = newRunnerProfile({ ...form, raceDate: '2026-12-19' }, TODAY);
    const later = new Date(2027, 0, 6, 9, 0);
    const f = { ...formFromRunner(existing, lifter), surface: 'treadmill' as const };
    expect(validateRunnerForm(f, lifter, later)).not.toEqual([]);
    expect(validateRunnerForm(f, lifter, later, existing)).toEqual([]);
    expect(editRunnerProfile(existing, f, later).raceDate).toBe('2026-12-19');
  });

  it('won’t put the long run on a blacked-out day', () => {
    const blocked = { ...lifter, blackoutDays: [5, 6] };
    const issues = validateRunnerForm({ ...form, longRunDay: 5 }, blocked, TODAY);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ field: 'longRunDay' });
    expect(issues[0].message).toMatch(/Saturday is blacked out/);
    expect(validateRunnerForm({ ...form, longRunDay: 4 }, blocked, TODAY)).toEqual([]);
    expect(validateRunnerForm({ ...form, longRunDay: 9 }, lifter, TODAY)[0].field).toBe('longRunDay');
    // The default picks the first open weekend day, then works back through the week.
    expect(defaultRunnerForm(blocked).longRunDay).toBe(4);
    expect(defaultRunnerForm({ blackoutDays: [5] }).longRunDay).toBe(6);
    expect(defaultRunnerForm(null).longRunDay).toBe(5);
  });
});

describe('editRunnerProfile', () => {
  // Four weeks in, repeating a week lighter.
  const existing: RunnerProfile = { ...newRunnerProfile({ ...form, goal: '10k', ability: 'run_15min', raceDate: '2027-03-14' }, new Date(2026, 9, 21)), step: 3, stepWeek: MONDAY, lighter: true };
  const same = formFromRunner(existing, lifter);


  it('keeps the pace when nothing restarts the program, and works it out again when something does', () => {
    const sore: OnboardingAnswers = { ...lifter, limitations: ['knees'] };
    const started = newRunnerProfile(form, TODAY, sore);
    expect([started.slow, started.quality]).toEqual([true, 'tempo']);
    // The knees are fine now. A change that keeps the runner's place keeps the pace too.
    const kept = editRunnerProfile({ ...started, step: 6 }, { ...form, runsPerWeek: 4 }, TODAY, lifter);
    expect([kept.step, kept.slow, kept.quality]).toEqual([6, true, 'tempo']);
    // A new goal starts the program again, at the pace that fits today.
    const again = editRunnerProfile({ ...started, step: 6 }, { ...form, goal: '10k' }, TODAY, lifter);
    expect([again.step, again.slow, again.quality]).toEqual([0, false, 'all']);
    // A profile from before the pace was stored gets it as of the week its program started.
    const { slow: _slow, quality: _quality, ...old } = started;
    const filled = editRunnerProfile(old, { ...form, runsPerWeek: 4 }, new Date(2031, 0, 6), { ...lifter, birthYear: 1972 });
    expect([filled.slow, filled.quality]).toEqual([false, 'all']);
  });

  it('keeps what the program remembers about the runner through an edit', () => {
    const base = newRunnerProfile({ ...form, goal: '10k', ability: 'run_30min' }, TODAY, lifter);
    const remembered: RunnerProfile = { ...base, step: 4, skippedOn: MONDAY, off: { from: 6, weeks: 2, minutes: 96 }, easyWeek: true, entryRung: 3, peakStep: 9, prevHardDay: 6 };
    expect(editRunnerProfile(remembered, { ...formFromRunner(remembered, lifter), surface: 'treadmill' }, TODAY, lifter)).toEqual({ ...remembered, surface: 'treadmill' });
  });

  it('changes nothing when the form is unchanged', () => {
    expect(restartsProgram(existing, same)).toBe(false);
    expect(editRunnerProfile(existing, same, TODAY)).toEqual(existing);
  });

  it('keeps the runner’s place when only the details change', () => {
    const f: RunnerForm = { ...same, runsPerWeek: 4, longRunDay: 6, runDays: [1, 3, 6], raceDate: '2027-04-10', surface: 'treadmill' };
    expect(restartsProgram(existing, f)).toBe(false);
    expect(editRunnerProfile(existing, f, TODAY)).toEqual({
      ...existing,
      runsPerWeek: 4,
      longRunDay: 6,
      runDays: [1, 3, 6],
      raceDate: '2027-04-10',
      surface: 'treadmill',
    });
    // Taking the race date away keeps the place too.
    const noRace = editRunnerProfile(existing, { ...same, raceDate: '' }, TODAY);
    expect(noRace).toMatchObject({ step: 3, stepWeek: MONDAY, startedOn: existing.startedOn, lighter: true });
    expect('raceDate' in noRace).toBe(false);
  });

  it.each([
    ['goal', { goal: '5k' as const }],
    ['ability', { ability: 'run_30min' as const }],
  ])('starts the program again when the %s changes', (_what, patch) => {
    const f = { ...same, ...patch };
    expect(restartsProgram(existing, f)).toBe(true);
    const next = editRunnerProfile(existing, f, TODAY);
    expect(next).toEqual(newRunnerProfile(f, TODAY));
    expect(next).toMatchObject({ step: 0, startedOn: MONDAY, stepWeek: MONDAY, raceDate: '2027-03-14' });
    expect(next.lighter).toBeUndefined();
  });
});

describe('runnerSummary', () => {
  it('says how long the program is and what week one looks like, with no race date', () => {
    const runner = newRunnerProfile(form, TODAY);
    const lines = runnerSummary(runner, lifter, TODAY);
    expect(lines).toHaveLength(3);
    expect(programWeeks(runner, lifter, TODAY)).toBe(12);
    expect(lines[0]).toBe('12 weeks of run/walk, building up to 30 minutes of running without stopping.');
    expect(lines[1]).toBe('Week 1: 3 runs, each one: Run 1 min, walk 2 min × 8. Every run starts and ends with a 5 minute walk.');
    expect(lines[2]).toMatch(/^No race date/);
    expect(runnerWeekLabel(runner, lifter, TODAY)).toBe('Week 1 of 12');
  });

  it('splits a race plan into its run/walk weeks and the plan after them', () => {
    const runner = newRunnerProfile({ ...form, goal: '10k', ability: 'run_15min' }, TODAY);
    expect(runnerSummary(runner, lifter, TODAY)[0]).toBe('15 weeks in all: 5 weeks of run/walk to reach 30 minutes without stopping, then the 10-week 10K plan.');
    const strong = newRunnerProfile({ ...form, goal: 'half', ability: 'run_60min', runsPerWeek: 4 }, TODAY);
    const lines = runnerSummary(strong, lifter, TODAY);
    expect(lines[0]).toMatch(/^18 weeks of mostly easy running for the Half marathon/);
    const from30 = runnerSummary(newRunnerProfile({ ...form, goal: 'half', ability: 'run_30min' }, TODAY), lifter, TODAY);
    expect(from30[0]).toMatch(/^24 weeks of mostly easy running for the Half marathon/);
    expect(lines[1]).toBe('Week 1: Easy run 30 min; Easy run 30 min; Long run 45 min; Easy run 30 min. Every run starts and ends with a 5 minute walk.');
  });

  it('says when the slower pace applies', () => {
    const sore = { ...lifter, limitations: ['knees' as const] };
    const runner = newRunnerProfile(form, TODAY, sore);
    const lines = runnerSummary(runner, sore, TODAY);
    expect(lines[0]).toMatch(/^24 weeks of run\/walk/);
    expect(lines[0]).toMatch(/two weeks on each step/);
    // The pace was fixed when the program started: losing the limitation later does not change the program.
    expect(runnerSummary(runner, lifter, TODAY)).toEqual(lines);
    expect(runnerSummary(newRunnerProfile(form, TODAY, lifter), sore, TODAY)[0]).toMatch(/^12 weeks of run\/walk/);
  });

  it('says a comfortable race date fits', () => {
    const runner = newRunnerProfile({ ...form, goal: '10k', ability: 'run_30min', raceDate: '2027-03-14' }, TODAY);
    const week = planRunWeek(runner, lifter, TODAY);
    expect(week.tooClose).toBe(false);
    const last = runnerSummary(runner, lifter, TODAY)[2];
    expect(last).toBe(`Race day (Sunday, March 14) is in ${week.weeksToRace} weeks. That is enough time for the full program.`);
  });

  it('is honest when race day comes too soon', () => {
    // A 10K three weeks away for someone who can run 15 minutes: the program needs 15 weeks.
    const runner = newRunnerProfile({ ...form, goal: '10k', ability: 'run_15min', raceDate: '2026-12-12' }, TODAY);
    const week = planRunWeek(runner, lifter, TODAY);
    expect(week).toMatchObject({ tooClose: true, weeksToRace: 3, weeksShort: 11 });
    const longest = longestRunBeforeRace(runner, lifter, TODAY);
    const last = runnerSummary(runner, lifter, TODAY)[2];
    expect(last).toMatch(/^Race day \(Saturday, December 12\) is in 3 weeks, and the full program takes 15 weeks from here\./);
    expect(last).toMatch(/won’t rush you/);
    expect(last).toMatch(/builds as far as is safe/);
    expect(last).toContain(`about ${longest} minutes`);
    expect(last).toMatch(/Walk breaks on race day are fine\.$/);
    expect(runnerWeekLabel(runner, lifter, TODAY)).toBe('Week 1 of 4');
  });

  it('says plainly when the plan cannot safely get the runner ready by race day, and suggests a later date or shorter goal', () => {
    // A 10K in under four weeks for someone who cannot run yet.
    const runner = newRunnerProfile({ ...form, goal: '10k', ability: 'none', raceDate: '2026-12-12' }, TODAY, lifter);
    expect(planRunWeek(runner, lifter, TODAY).raceUnready).toBe(true);
    const lines = runnerSummary(runner, lifter, TODAY);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toMatch(/^Val can’t safely get you ready for a 10K by Saturday, December 12/);
    expect(lines[3]).toMatch(/A later date or a shorter goal would be safer\./);
    expect(lines[3]).toMatch(/race day in the plan is run\/walk and kept short/);
    // With time for the full program there is no such line.
    const fine = newRunnerProfile({ ...form, goal: '10k', ability: 'run_30min', raceDate: '2027-03-14' }, TODAY, lifter);
    expect(runnerSummary(fine, lifter, TODAY)).toHaveLength(3);
    expect(runnerSummary(fine, lifter, TODAY).join(' ')).not.toMatch(/can’t safely/);
  });

  it('never promises a finishing time', () => {
    for (const goal of GOALS) {
      for (const ability of ABILITIES) {
        for (const raceDate of ['', '2026-11-21', '2026-12-12', '2027-06-12']) {
          const text = runnerSummary(newRunnerProfile({ ...form, goal, ability, raceDate }, TODAY), lifter, TODAY).join(' ');
          expect(text).not.toMatch(/finish(ing)? time|you will finish|you’ll finish|pace of|per mile|mph/i);
          expect(text).not.toMatch(/undefined|NaN|null/);
        }
      }
    }
  });

  it('says so once race day has passed', () => {
    const runner = newRunnerProfile({ ...form, goal: '5k', ability: 'run_30min', raceDate: '2026-11-21' }, TODAY);
    const later = new Date(2026, 11, 2, 9, 0);
    expect(runnerSummary(runner, lifter, later)[2]).toMatch(/^Race day \(Saturday, November 21\) has passed/);
    expect(runnerWeekLabel(runner, lifter, later)).toMatch(/^Program finished/);
  });
});

describe('runnerWarnings', () => {
  it('has nothing to say about a week with room in it', () => {
    expect(runnerWarnings({ ...form, runDays: [1, 3, 5] }, lifter, null, TODAY)).toEqual([]);
  });

  it('warns, without blocking, when the run days leave no day off', () => {
    // Lifting Monday to Friday; runs picked for Saturday, Sunday and Wednesday.
    const busy: OnboardingAnswers = { ...lifter, daysPerWeek: 5 };
    const f: RunnerForm = { ...form, runDays: [2, 5, 6] };
    expect(validateRunnerForm(f, busy, TODAY)).toEqual([]);
    const warnings = runnerWarnings(f, busy, buildRulePlan(busy, TODAY), TODAY);
    expect(warnings[0]).toMatch(/leave no day without a run or a lift/);
    // The same thing is not said twice.
    expect(warnings.filter((w) => /no day without a run or a lift/.test(w))).toHaveLength(1);
    // With a free day among the picks there is no such warning.
    expect(runnerWarnings({ ...form, runDays: [0, 2, 4] }, busy, buildRulePlan(busy, TODAY), TODAY).join(' ')).not.toMatch(/no day without/);
  });

  it('passes on what the first week’s runs would have to give up', () => {
    // Only two open days and three runs: one run has nowhere to go.
    const tight: OnboardingAnswers = { ...lifter, daysPerWeek: 2, blackoutDays: [0, 1, 2, 3, 4] };
    const warnings = runnerWarnings({ ...form, longRunDay: 5 }, tight, null, TODAY);
    expect(warnings.join(' ')).toMatch(/Left off this week: one run\/walk session\. There was no open day for it this week\./);
  });
});

describe('stopRunnerPlan', () => {
  const runner = newRunnerProfile(form, TODAY);

  it('is a no-op for someone who isn’t following the program', () => {
    const plan = withRuleCardio(buildRulePlan(lifter, TODAY), lifter);
    const out = stopRunnerPlan(lifter, plan);
    expect(out.answers).toBe(lifter);
    expect(out.plan).toBe(plan);
    expect(stopRunnerPlan({ ...lifter, runner: null }, null).plan).toBeNull();
  });

  it('takes the runs off and puts the cardio finisher back on a starter plan', () => {
    const before = withRuleCardio(buildRulePlan(lifter, TODAY), lifter);
    const answers = { ...lifter, runner };
    const running = runnerPlan(before, answers, TODAY, []);
    expect(runsOf(running)).toHaveLength(3);
    // While running, the finisher is off: the runs are the cardio.
    expect(running.days.flatMap((d) => d.cardio ?? []).every((c) => c.run)).toBe(true);
    expect(before.rationale).toMatch(/Each day ends with 12 minutes of incline walk/);
    expect(running.rationale).not.toMatch(/Each day ends with/);
    expect(before.rationale.startsWith(running.rationale)).toBe(true);

    const out = stopRunnerPlan(answers, running);
    expect(out.answers).toEqual({ ...lifter, runner: null });
    expect(out.plan.days.some(hasRun)).toBe(false);
    // Exactly the plan the person had before they started running.
    expect(out.plan).toEqual(before);
    expect(out.plan.days.every((d) => d.cardio?.length === 1 && d.cardio[0].name === ruleCardio(lifter)!.name)).toBe(true);
  });

  describe('on a plan from generatePlan', () => {
    // generatePlan reads the clock, and a week set out from Friday on leaves runs off on purpose. So the day is fixed here.
    beforeEach(() => {
      jest.useFakeTimers({ now: TODAY });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('gives a plan built for a runner the finisher a non-runner would have', async () => {
      const answers = { ...lifter, runner };
      const built = await generatePlan(answers, false);
      expect(built.weekStart).toBe(MONDAY);
      expect(runsOf(built)).toHaveLength(3);
      const out = stopRunnerPlan(answers, built);
      expect(out.plan.days).toEqual((await generatePlan(lifter, false)).days);
      expect(out.plan.rationale).toMatch(/Each day ends with 12 minutes of incline walk/);
    });

    it('does so whatever day of the week the plan was built on', async () => {
      const answers = { ...lifter, runner };
      for (let day = 0; day < 7; day++) {
        jest.setSystemTime(new Date(2026, 10, 16 + day, 9, 0));
        const built = await generatePlan(answers, false);
        expect(built.days.some(hasRun)).toBe(true);
        const out = stopRunnerPlan(answers, built);
        expect(out.plan.days.some(hasRun)).toBe(false);
        expect(out.plan.days).toEqual((await generatePlan(lifter, false)).days);
        expect(out.plan.rationale).toMatch(/Each day ends with 12 minutes of incline walk/);
      }
    });
  });

  it('adds no finisher when the goals don’t call for one', () => {
    const strong: OnboardingAnswers = { ...lifter, goals: ['strength'], runner };
    const lifts = buildRulePlan(strong, TODAY);
    const out = stopRunnerPlan(strong, runnerPlan(lifts, strong, TODAY, []));
    expect(out.plan).toEqual(lifts);
  });

  it('gives an AI plan back with its lifts and no cardio: the coach’s cardio came off when the runs went on', () => {
    const answers = { ...lifter, runner };
    const lifts = buildRulePlan(lifter, TODAY);
    const ai: WeeklyPlan = { ...lifts, source: 'ai', days: lifts.days.map((d, i) => (i === 0 ? { ...d, cardio: [{ machine: 'bike', name: 'Easy spin', minutes: 10, cue: 'Easy.' }] } : d)) };
    const running = replaceRuns(ai, answers, TODAY, []).plan;
    expect(running.days.flatMap((d) => d.cardio ?? []).every((c) => c.run)).toBe(true);
    const out = stopRunnerPlan(answers, running);
    expect(out.plan.days.map((d) => [d.id, d.exercises])).toEqual(lifts.days.map((d) => [d.id, d.exercises]));
    expect(out.plan.days.flatMap((d) => d.cardio ?? [])).toEqual([]);
    expect(out.plan.source).toBe('ai');
  });
});

describe('runnerPlan', () => {
  it('keeps the lifts and dates the plan this week', () => {
    const answers = { ...lifter, runner: newRunnerProfile(form, NEXT_WEEK) };
    const old = withRuleCardio(buildRulePlan(lifter, TODAY), lifter);
    const plan = runnerPlan(old, answers, NEXT_WEEK, []);
    expect(plan.weekStart).toBe('2026-11-23');
    expect(plan.days.filter((d) => d.exercises.length).map((d) => [d.id, d.exercises])).toEqual(old.days.map((d) => [d.id, d.exercises]));
    expect(runnerPlan(old, lifter, NEXT_WEEK, [])).toBe(old);
  });

  it('makes the runs the only cardio on an AI plan, on run days and every other day', () => {
    const answers = { ...lifter, daysPerWeek: 5 as const, runner: newRunnerProfile(form, TODAY) };
    const lifts = buildRulePlan(answers, TODAY);
    const ai: WeeklyPlan = { ...lifts, source: 'ai', days: lifts.days.map((d) => ({ ...d, cardio: [{ machine: 'bike' as const, name: 'Easy spin', minutes: 10, cue: 'Easy.' }] })) };
    const plan = runnerPlan(ai, answers, TODAY, []);
    for (const d of plan.days) {
      if (hasRun(d)) expect(d.cardio).toHaveLength(1);
      else expect(d.cardio ?? []).toEqual([]);
    }
  });
});

describe('setting up, changing and stopping, saved on the phone', () => {
  let store: LocalStore;
  let savePlan: ReturnType<typeof jest.spyOn>;
  let saveProfile: ReturnType<typeof jest.spyOn>;
  const never = async (): Promise<WeeklyPlan> => {
    throw new Error('not needed');
  };
  const load = async () => ({ profile: (await store.getProfile()) as Profile, plan: await store.getPlan() });

  const session: WorkoutSession = {
    id: 'run-1',
    userId: 'local',
    loggedBy: 'local',
    planDayId: 'day-5',
    title: 'Run and walk',
    startedAt: new Date(2026, 10, 18, 7, 0).toISOString(),
    finishedAt: new Date(2026, 10, 18, 7, 34).toISOString(),
    sets: [],
    cardio: [{ machine: 'outdoor', durationSec: 2040, run: { kind: 'run_walk', source: 'manual', effort: 'right' } }],
  };

  beforeEach(async () => {
    kept.clear();
    store = new LocalStore();
    await store.saveProfile('Sam', lifter);
    await store.savePlan(await generatePlan(lifter, false));
    savePlan = jest.spyOn(store, 'savePlan');
    saveProfile = jest.spyOn(store, 'saveProfile');
  });

  it('saves, reloads, edits and stops', async () => {
    const before = (await store.getPlan())!;
    expect(before.days.every((d) => d.cardio?.length === 1 && !hasRun(d))).toBe(true);

    // Set up.
    const saved = await saveRunner(store, await load(), { ...form, goal: '10k', ability: 'run_30min', raceDate: '2027-03-14' }, TODAY, never);
    let now = await load();
    expect(now.profile.displayName).toBe('Sam');
    expect(now.profile.answers).toEqual(saved.answers);
    expect(now.profile.answers).toMatchObject(lifter);
    expect(now.profile.answers?.runner).toEqual({ goal: '10k', ability: 'run_30min', runsPerWeek: 3, longRunDay: 5, raceDate: '2027-03-14', surface: 'outdoor', startedOn: MONDAY, step: 0, stepWeek: MONDAY, slow: false, quality: 'all' });
    expect(now.plan).toEqual(saved.plan);
    // Set up on a Wednesday: every run of the week is there, on Wednesday or later, never on a day already gone.
    const byRun = (runs: PlanRun[]) => runs.map((r) => JSON.stringify(r)).sort();
    expect(byRun(runsOf(now.plan!))).toEqual(byRun(planRunWeek(now.profile.answers!.runner!, lifter, TODAY).runs));
    expect(now.plan!.days.filter(hasRun).every((d) => d.dayOfWeek >= 2)).toBe(true);
    expect(now.plan!.days.find((d) => d.dayOfWeek === 5)?.cardio?.[0].run?.kind).toBe('long');
    // The lifts are untouched.
    expect(now.plan!.days.filter((d) => d.exercises.length).map((d) => [d.id, d.title, d.exercises])).toEqual(before.days.map((d) => [d.id, d.title, d.exercises]));
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect(savePlan).toHaveBeenCalledTimes(1);

    // Opening Today or Plan in the same week saves nothing more.
    savePlan.mockClear();
    saveProfile.mockClear();
    expect((await ensureRunWeek(store, TODAY)).changed).toBe(false);
    expect((await ensureRunWeek(store, new Date(2026, 10, 22, 23, 0))).changed).toBe(false);
    expect(savePlan).not.toHaveBeenCalled();
    expect(saveProfile).not.toHaveBeenCalled();

    // A run is logged, then the long run moves to Sunday on a treadmill.
    await store.saveSession(session);
    const edited = await saveRunner(store, now, { ...formFromRunner(now.profile.answers!.runner!, lifter), longRunDay: 6, surface: 'treadmill' }, TODAY, never);
    now = await load();
    expect(now.profile.answers?.runner).toEqual({ ...saved.answers.runner, longRunDay: 6, surface: 'treadmill' });
    expect(now.plan).toEqual(edited.plan);
    const long = now.plan!.days.find((d) => (d.cardio ?? []).some((c) => c.run?.kind === 'long'));
    expect(long?.dayOfWeek).toBe(6);
    expect(long?.cardio?.[0].machine).toBe('treadmill');
    expect(runsOf(now.plan!)).toHaveLength(3);
    expect((await ensureRunWeek(store, TODAY)).changed).toBe(false);

    // A new goal starts again, a week later.
    const restarted = await saveRunner(store, now, { ...formFromRunner(now.profile.answers!.runner!, lifter), goal: '5k' }, NEXT_WEEK, never);
    expect(restarted.answers.runner).toMatchObject({ goal: '5k', step: 0, startedOn: '2026-11-23', stepWeek: '2026-11-23' });
    expect(restarted.plan.weekStart).toBe('2026-11-23');
    expect((await ensureRunWeek(store, NEXT_WEEK)).changed).toBe(false);

    // Stop.
    savePlan.mockClear();
    saveProfile.mockClear();
    const stopped = await stopRunner(store, await load());
    now = await load();
    expect(stopped.changed).toBe(true);
    expect(now.profile.answers).toEqual({ ...lifter, runner: null });
    expect(now.plan!.days.some(hasRun)).toBe(false);
    expect(now.plan!.days).toEqual(before.days);
    expect(now.plan!.rationale).toBe(before.rationale);
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect(savePlan).toHaveBeenCalledTimes(1);
    // The logged run is still in the history.
    expect(await store.listSessions()).toEqual([session]);
    // And nothing brings the runs back.
    expect((await ensureRunWeek(store, new Date(2026, 11, 2))).changed).toBe(false);

    // Stopping again does nothing.
    savePlan.mockClear();
    saveProfile.mockClear();
    expect((await stopRunner(store, now)).changed).toBe(false);
    expect(savePlan).not.toHaveBeenCalled();
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('saves nothing when the form has a problem', async () => {
    await expect(saveRunner(store, await load(), { ...form, goal: 'half', ability: 'run_5min' }, TODAY, never)).rejects.toThrow(/30 minutes/);
    await expect(saveRunner(store, await load(), { ...form, raceDate: '2026-11-18' }, TODAY, never)).rejects.toThrow(/after today/);
    expect(saveProfile).not.toHaveBeenCalled();
    expect(savePlan).not.toHaveBeenCalled();
  });

  it('puts the old profile back when the plan can’t be saved, so nobody is a runner with no runs', async () => {
    savePlan.mockImplementationOnce(async () => {
      throw new Error('offline');
    });
    await expect(saveRunner(store, await load(), form, TODAY, never)).rejects.toThrow('offline');
    const now = await load();
    expect(now.profile.answers).toEqual(lifter);
    expect(now.plan!.days.some(hasRun)).toBe(false);
    // Trying again works.
    await saveRunner(store, now, form, TODAY, never);
    expect(runsOf((await store.getPlan())!)).toHaveLength(3);
  });

  it('keeps the running profile when stopping can’t save the plan', async () => {
    await saveRunner(store, await load(), form, TODAY, never);
    const running = await load();
    savePlan.mockImplementationOnce(async () => {
      throw new Error('offline');
    });
    await expect(stopRunner(store, running)).rejects.toThrow('offline');
    expect(await load()).toEqual(running);
  });

  it('builds a plan when there is none, and falls back to the starter plan if that fails', async () => {
    kept.delete([...kept.keys()].find((k) => kept.get(k)?.includes('"weekStart"'))!);
    expect(await store.getPlan()).toBeNull();
    const built = await saveRunner(store, await load(), form, TODAY, (a) => generatePlan(a, false));
    expect(runsOf(built.plan)).toHaveLength(3);
    expect(built.plan.days.filter((d) => d.exercises.length)).toHaveLength(3);

    const fallback = await saveRunner(store, { profile: (await load()).profile, plan: null }, form, TODAY, never);
    expect(fallback.plan.source).toBe('rules');
    expect(runsOf(fallback.plan)).toHaveLength(3);
    expect(await store.getPlan()).toEqual(fallback.plan);
  });
});
