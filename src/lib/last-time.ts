// What an exercise's sets start at: what was really lifted last time, set by
// set. Val's idea for today is shown beside them and only used when tapped.
import { type CoachProfile, suggestLoad } from './coach';
import { lastSetsFor } from './progress';
import type { PlanExercise, WorkoutSession } from './types';
import type { Load, LoadFor } from './workout-flow';

/**
 * Last time's sets for this exercise, in order. Someone doing it for the first
 * time starts at Val's weight for them, since there is nothing to fill in. A
 * move with a weight on the plan always gets a number, so one can be typed.
 */
export function startingLoad(history: WorkoutSession[], exercise: PlanExercise, coach: CoachProfile | null, now?: Date): Load {
  const last = lastSetsFor(history, exercise.name).map((s) => ({ weightLb: s.weightLb ?? (exercise.startWeightLb === null ? null : 0), reps: s.reps }));
  if (last.length) return { ...last[last.length - 1], sets: last };
  const s = suggestLoad(history, exercise.name, exercise, coach, now);
  return { weightLb: s.weightLb, reps: s.reps };
}

/** The same, ready to hand to a workout, for one person. */
export const startWith =
  (history: WorkoutSession[], coach: CoachProfile | null): LoadFor =>
  (exercise) =>
    startingLoad(history, exercise, coach);
