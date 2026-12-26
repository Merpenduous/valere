import { httpsCallable } from 'firebase/functions';

import { firebase } from './firebase';
import { cleanPlanCardio } from './cardio';
import { applySchedule, buildRulePlan, isValidPlan, mondayOf, withRuleCardio, withSchedule } from './plan';
import { type PlanHistory, planHistory } from './plan-history';
import { aiRunConstraints, aiRunWeek, type AiRunWeek, answersForCoach, coachRunnerPlan } from './run-ai';
import { replaceRuns, weekDone } from './run-plan';
import { planRunWeek } from './run-program';
import type { OnboardingAnswers, WeeklyPlan, WorkoutSession } from './types';

type PlanRequest = { answers: Omit<OnboardingAnswers, 'runner'> | OnboardingAnswers; weekStart: string; runWeek?: AiRunWeek; history?: PlanHistory };

/**
 * Ask the AI coach for a plan. Falls back to the built-in rule-based plan when
 * there is no backend, the user isn't signed in, or the service fails, so
 * onboarding always finishes.
 *
 * Someone following the running program gets this week's runs worked out by
 * the built-in rules on both paths, and no cardio finisher: the runs are the
 * cardio. The coach is told what the runs are (kind, length, a short label)
 * and where they may go, and chooses their days around the lifts. Its choice
 * is checked here; if it breaks any rule the built-in rules place the runs
 * around the coach's lifts instead. The running profile itself is not sent.
 *
 * `sessions` are the person's logged workouts. A run already done this week
 * stays on the day it was done on every path: the coach is told it is fixed
 * there, and a placing that moves or repeats it is not used. They are also
 * where the coach's short training history comes from (see plan-history), so
 * a fresh plan keeps what is going well. `current` is the plan being
 * replaced, when there is one.
 */
export async function generatePlan(picked: OnboardingAnswers, signedIn: boolean, sessions: WorkoutSession[] = [], current: WeeklyPlan | null = null): Promise<WeeklyPlan> {
  // Blacked-out days are resolved here, so both the coach and the rules skip them.
  const answers = withSchedule(picked);
  const today = new Date();
  const weekStart = mondayOf(today);
  const runner = answers.runner ?? null;
  if (firebase && signedIn) {
    try {
      const call = httpsCallable<PlanRequest, { plan: WeeklyPlan }>(firebase.functions, 'generatePlan', { timeout: 120_000 });
      const past = planHistory(sessions, current, today);
      const history = past ? { history: past } : {};
      if (runner) {
        const week = planRunWeek(runner, answers, today);
        const done = weekDone(week.runs, sessions, today);
        const limits = aiRunConstraints(answers, week, done);
        // Two runs done on one day cannot both be shown to the coach as fixed (it places one run a day), so the rules place that week.
        const tellable = new Set(done.fixed.map((f) => f.dayOfWeek)).size === done.fixed.length;
        const runWeek = tellable ? aiRunWeek(week.runs, limits, limits.doneDays) : null;
        const { data } = await call({ answers: answersForCoach(answers), weekStart, ...(runWeek ? { runWeek } : {}), ...history });
        const built = coachRunnerPlan(data?.plan, answers, week, today, weekStart, runWeek !== null, sessions);
        if (built) return { ...built.plan, startedOn: today.toISOString() };
      } else {
        // Someone who stopped running still has an empty `runner` on their answers. It is not sent either.
        const { data } = await call({ answers: answersForCoach(answers), weekStart, ...history });
        const raw = data?.plan;
        const plan = {
          ...(raw ?? {}),
          weekStart,
          // New workouts start today, so no day before today is ever called missed.
          startedOn: today.toISOString(),
          // Cardio is checked here so a stray machine name never reaches the logger.
          days: Array.isArray(raw?.days) ? raw.days.map((d) => ({ ...d, exercises: d.exercises ?? [], cardio: cleanPlanCardio(d.cardio) })) : [],
        };
        if (isValidPlan(plan)) return applySchedule(plan, answers);
      }
    } catch {
      // fall through to rules
    }
  }
  if (runner) return replaceRuns(buildRulePlan(answers, today), answers, today, sessions).plan;
  return withRuleCardio(buildRulePlan(answers), answers);
}
