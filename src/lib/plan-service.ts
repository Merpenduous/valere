import { buildRulePlan, isValidPlan, mondayOf } from './plan';
import { supabase } from './supabase';
import type { OnboardingAnswers, WeeklyPlan } from './types';

/**
 * Ask the AI coach for a plan. Falls back to the built-in rule-based plan when
 * there is no backend, the user isn't signed in, or the service fails, so
 * onboarding always finishes.
 */
export async function generatePlan(answers: OnboardingAnswers, signedIn: boolean): Promise<WeeklyPlan> {
  const weekStart = mondayOf(new Date());
  if (supabase && signedIn) {
    try {
      const { data, error } = await supabase.functions.invoke('generate-plan', { body: { answers, weekStart } });
      const plan = { ...(data?.plan ?? {}), weekStart };
      if (!error && isValidPlan(plan)) return plan;
    } catch {
      // fall through to rules
    }
  }
  return buildRulePlan(answers);
}
