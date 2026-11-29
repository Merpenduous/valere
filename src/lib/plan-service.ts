import { httpsCallable } from 'firebase/functions';

import { firebase } from './firebase';
import { applySchedule, buildRulePlan, isValidPlan, mondayOf } from './plan';
import type { OnboardingAnswers, WeeklyPlan } from './types';

/**
 * Ask the AI coach for a plan. Falls back to the built-in rule-based plan when
 * there is no backend, the user isn't signed in, or the service fails, so
 * onboarding always finishes.
 */
export async function generatePlan(answers: OnboardingAnswers, signedIn: boolean): Promise<WeeklyPlan> {
  const weekStart = mondayOf(new Date());
  if (firebase && signedIn) {
    try {
      const call = httpsCallable<{ answers: OnboardingAnswers; weekStart: string }, { plan: WeeklyPlan }>(
        firebase.functions,
        'generatePlan',
        { timeout: 120_000 },
      );
      const { data } = await call({ answers, weekStart });
      const plan = { ...(data?.plan ?? {}), weekStart };
      if (isValidPlan(plan)) return applySchedule(plan, answers);
    } catch {
      // fall through to rules
    }
  }
  return buildRulePlan(answers);
}
