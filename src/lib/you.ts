// What the You page adds up and saves: this week against the plan, and the
// person's own reason for training. Pure functions only.
import { mondayOf } from './plan';
import { hasRun, weekParts } from './run-plan';
import type { Goal, OnboardingAnswers, WeeklyPlan, WorkoutSession } from './types';

/**
 * This week's workouts against the plan, for "1 of 3". Cardio logged on its
 * own and anything logged on the spot is extra, not one of the plan's days. A runner's
 * lifts and runs are counted separately, the same way the plan ticks them off.
 */
export function weekCount(plan: Pick<WeeklyPlan, 'days'> | null | undefined, sessions: WorkoutSession[], now: Date): { done: number; planned: number } {
  if (plan?.days.some(hasRun)) {
    const parts = weekParts(plan, sessions, now);
    return { done: parts.done, planned: parts.total };
  }
  const week = mondayOf(now);
  const done = sessions.filter((s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === week && !s.extra && (s.sets.length > 0 || s.planDayId !== null)).length;
  return { done, planned: plan?.days.length ?? 0 };
}

/**
 * "1 of 3" and "this week". Doing more than planned is said as it is, never
 * "4 of 3". What was logged on the spot is said beside it: "plus 1 extra".
 */
export function weekCountLabel({ done, planned }: { done: number; planned: number }, extras = 0): { value: string; label: string } {
  const plus = extras > 0 ? `, plus ${extras} extra` : '';
  if (planned === 0) return { value: String(done + extras), label: 'this week' };
  if (done > planned) return { value: String(done), label: `this week, ${planned} planned${plus}` };
  return { value: `${done} of ${planned}`, label: `this week${plus}` };
}

/** The answers with a new reason for training. Everything else is kept as it was, and the plan is not touched. */
export function withReason(answers: OnboardingAnswers, goals: Goal[], note: string): OnboardingAnswers {
  const { goalNote: _old, ...rest } = answers;
  const goalNote = note.trim();
  return { ...rest, goals, ...(goalNote ? { goalNote } : {}) };
}
