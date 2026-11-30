import { httpsCallable } from 'firebase/functions';

import { firebase } from './firebase';
import { cleanPlanCardio } from './cardio';
import { applySchedule, buildRulePlan, isValidPlan, mondayOf, withRuleCardio, withSchedule } from './plan';
import type { OnboardingAnswers, WeeklyPlan } from './types';

/**
 * Ask the AI coach for a plan. Falls back to the built-in rule-based plan when
 * there is no backend, the user isn't signed in, or the service fails, so
 * onboarding always finishes.
 */
export async function generatePlan(picked: OnboardingAnswers, signedIn: boolean): Promise<WeeklyPlan> {
  // Blacked-out days are resolved here, so both the coach and the rules skip them.
  const answers = withSchedule(picked);
  const weekStart = mondayOf(new Date());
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
      if (isValidPlan(plan)) return applySchedule(plan, answers);
    } catch {
      // fall through to rules
    }
  }
  return withRuleCardio(buildRulePlan(answers), answers);
}
