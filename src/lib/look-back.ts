// The look-back card on the Plan tab: last week in a few plain lines, before
// this week's plan. It counts what was done, names what got better, and says
// one thing about the week ahead. It never scolds a short week.
import { mondayOf } from './plan';
import type { WeeklyPlan, WorkoutSession } from './types';

export type LookBack = {
  /** Monday of the week being looked back on, as YYYY-MM-DD. */
  weekStart: string;
  /** Workouts finished that week (cardio logged on its own is not one of them). */
  done: number;
  /** Workouts the plan has in a week. */
  planned: number;
  /** One short sentence: how the week went. */
  headline: string;
  /** Up to three things that got better, e.g. "Goblet squat: up 5 lb, to 25 lb". */
  wins: string[];
  /** One sentence about this week. */
  nudge: string;
};

const finished = (s: WorkoutSession) => s.finishedAt !== null;
/** A workout from the plan, or one with sets in it. A walk logged on its own is extra. */
const isWorkout = (s: WorkoutSession) => s.sets.length > 0 || s.planDayId !== null;
const key = (name: string) => name.trim().toLowerCase();

type Best = { name: string; weight: number | null; reps: number };

/** The best set of each exercise in these workouts: heaviest weight, then most reps. */
function bests(sessions: WorkoutSession[]): Map<string, Best> {
  const out = new Map<string, Best>();
  for (const s of sessions) {
    for (const set of s.sets) {
      const k = key(set.exercise);
      const cur = out.get(k);
      const w = set.weightLb ?? -1;
      const cw = cur ? (cur.weight ?? -1) : -Infinity;
      if (!cur || w > cw || (w === cw && set.reps > cur.reps)) out.set(k, { name: set.exercise.trim(), weight: set.weightLb, reps: set.reps });
    }
  }
  return out;
}

function lastMonday(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
  return mondayOf(d);
}

/**
 * Last week, for the card at the top of the Plan tab. Null when there is
 * nothing to look back on yet: no plan, or no workout finished before this week.
 */
export function lookBack(plan: WeeklyPlan | null | undefined, sessions: WorkoutSession[], now = new Date()): LookBack | null {
  if (!plan?.days.length) return null;
  const thisWeek = mondayOf(now);
  const weekStart = lastMonday(now);
  const done = sessions.filter(finished);
  const weekOf = (s: WorkoutSession) => mondayOf(new Date(s.startedAt));
  const earlier = done.filter((s) => weekOf(s) < thisWeek);
  if (!earlier.length) return null;

  const last = earlier.filter((s) => weekOf(s) === weekStart && isWorkout(s));
  const before = earlier.filter((s) => weekOf(s) < weekStart);
  const planned = plan.days.length;
  const timed = new Set(plan.days.flatMap((d) => d.exercises.filter((e) => e.timed).map((e) => key(e.name))));

  // What got better against everything logged before last week.
  const then = bests(before);
  const gains: { text: string; size: number }[] = [];
  for (const [k, b] of bests(last)) {
    const prev = then.get(k);
    if (!prev) continue;
    if (b.weight !== null && prev.weight !== null && b.weight > prev.weight) {
      const up = Math.round((b.weight - prev.weight) * 10) / 10;
      gains.push({ text: `${b.name}: up ${up} lb, to ${b.weight} lb`, size: up / Math.max(prev.weight, 1) });
    } else if (b.weight === prev.weight && b.reps > prev.reps) {
      const unit = timed.has(k) ? 'seconds' : b.reps - prev.reps === 1 ? 'rep' : 'reps';
      const what = timed.has(k) ? `${b.reps} seconds` : `${b.reps} reps`;
      gains.push({ text: `${b.name}: ${b.reps - prev.reps} more ${unit}, to ${what}`, size: (b.reps - prev.reps) / Math.max(prev.reps, 1) / 2 });
    }
  }
  const wins = gains
    .sort((a, b) => b.size - a.size)
    .slice(0, 3)
    .map((g) => g.text);

  const n = last.length;
  const headline =
    n === 0
      ? 'No workouts last week. That happens.'
      : n >= planned
        ? `${n === planned ? `All ${planned}` : n} workouts done last week.`
        : `${n} of ${planned} workouts done last week.`;
  const nudge =
    n === 0
      ? 'This week is a fresh start. One workout is enough to be back.'
      : n >= planned
        ? wins.length
          ? 'Same days this week, and Val keeps adding a little where it felt right.'
          : 'Same days this week. Steady weeks are what make it stick.'
        : `Same plan this week. See if you can get ${n + 1 >= planned ? `all ${planned}` : `${n + 1}`} in.`;

  return { weekStart, done: n, planned, headline, wins, nudge };
}
