import { httpsCallable } from 'firebase/functions';

import { firebase } from './firebase';
import { cleanPlanCardio } from './cardio';
import { applySchedule, buildRulePlan, isValidPlan, mondayOf, withRuleCardio, withSchedule } from './plan';
import { replaceRuns, runsReplaceCardio } from './run-plan';
import type { OnboardingAnswers, WeeklyPlan } from './types';

/**
 * Ask the AI coach for a plan. Falls back to the built-in rule-based plan when
 * there is no backend, the user isn't signed in, or the service fails, so
 * onboarding always finishes.
 *
 * Someone following the running program gets this week's runs placed around
 * the lifts by the built-in rules on both paths, and no cardio finisher: the
 * runs are the cardio.
 */
export async function generatePlan(picked: OnboardingAnswers, signedIn: boolean): Promise<WeeklyPlan> {
  // Blacked-out days are resolved here, so both the coach and the rules skip them.
  const answers = withSchedule(picked);
  const today = new Date();
  const weekStart = mondayOf(today);
  const runner = Boolean(answers.runner);
  if (firebase && signedIn) {
    try {
      const call = httpsCallable<{ answers: OnboardingAnswers; weekStart: string }, { plan: WeeklyPlan }>(
        firebase.functions,
        'generatePlan',
        { timeout: 120_000 },
      );
      const { data } = await call({ answers, weekStart });
      const raw = data?.plan;
      const plan = {
        ...(raw ?? {}),
        weekStart,
        // Cardio is checked here so a stray machine name never reaches the logger.
        days: Array.isArray(raw?.days) ? raw.days.map((d) => ({ ...d, exercises: d.exercises ?? [], cardio: cleanPlanCardio(d.cardio) })) : [],
      };
      if (isValidPlan(plan)) {
        const scheduled = applySchedule(plan, answers);
        // Runs are placed here, not by the coach; on a run day the run replaces the coach's cardio.
        return runner ? runsReplaceCardio(replaceRuns(scheduled, answers, today).plan) : scheduled;
      }
    } catch {
      // fall through to rules
    }
  }
  if (runner) return replaceRuns(buildRulePlan(answers, today), answers, today).plan;
  return withRuleCardio(buildRulePlan(answers), answers);
}
