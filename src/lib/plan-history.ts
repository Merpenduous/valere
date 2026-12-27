// The short training history that goes with a request for a fresh plan, so
// Val keeps the moves that are going well and starts from real weights
// instead of from zero. Built field by field: move names, weights, reps, how
// hard it felt, and counts. No dates, no notes, and nothing about sleep or
// the body.
import { readTime } from './days';
import { buildProgressIndex, exerciseKey } from './exercise-progress';
import { mondayOf, slotOf } from './plan';
import type { Effort, WeeklyPlan, WorkoutSession } from './types';
import { sendableName } from './val-request';

export type PlanHistory = {
  moves: {
    name: string;
    /** Top weight the last time, or null for bodyweight. */
    weightLb: number | null;
    /** Most reps at that weight, or seconds when `timed`. */
    reps: number;
    timed: boolean;
    effort: Effort | null;
    /** Workouts it was in. */
    times: number;
  }[];
  /** Workouts finished in each week, oldest first, this week so far at the end. */
  workoutsPerWeek: number[];
  /** Plan moves traded for something else during a workout, and how often. */
  swappedAway: { name: string; times: number }[];
};

type HistoryPlan = Pick<WeeklyPlan, 'days' | 'startedOn' | 'daysSetOn'>;

/** How far back it looks. */
export const HISTORY_WEEKS = 6;
const MAX_MOVES = 30;
const MAX_SWAPS = 10;

/**
 * The last six weeks in short, or null when there is nothing worth telling:
 * the request is then exactly what it was before history was sent.
 */
export function planHistory(sessions: WorkoutSession[], plan: HistoryPlan | null | undefined, now: Date): PlanHistory | null {
  const thisMonday = new Date(`${mondayOf(now)}T00:00:00`);
  const from = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7 * (HISTORY_WEEKS - 1));
  const recent = sessions
    .flatMap((s) => {
      const at = s.finishedAt ? readTime(s.startedAt) : null;
      return at && at >= from && at <= now && (s.sets ?? []).length ? [{ s, at }] : [];
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!recent.length) return null;

  const timedNames = (plan?.days ?? []).flatMap((d) => d.exercises.filter((e) => e.timed).map((e) => e.name));
  const index = buildProgressIndex(recent.map((r) => r.s), { timedNames });
  const moves = [...index.lifts.values()]
    .flatMap((g) => {
      const name = sendableName(g.label);
      const count = g.counted[g.counted.length - 1];
      const top = g.weighted.find((p) => p.sessionId === count.sessionId) ?? null;
      if (!name || (top?.value ?? 0) > 2000 || (top ?? count).reps > 3600) return [];
      const sets = recent.find((r) => r.s.id === count.sessionId)?.s.sets.filter((x) => exerciseKey(x.exercise) === g.key) ?? [];
      return [
        {
          name,
          weightLb: top?.value ?? null,
          reps: Math.round((top ?? count).reps),
          timed: index.timed.has(g.key),
          effort: [...sets].reverse().find((x) => x.effort)?.effort ?? null,
          times: Math.min(100, g.counted.length),
        },
      ];
    })
    .sort((a, b) => b.times - a.times || a.name.localeCompare(b.name))
    .slice(0, MAX_MOVES);
  if (!moves.length) return null;

  const weeks: number[] = [];
  for (let i = 0; i < HISTORY_WEEKS; i++) {
    const monday = mondayOf(new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7 * i));
    const count = recent.filter((r) => mondayOf(r.at) === monday).length;
    // Weeks before the first workout are not weeks off.
    if (weeks.length || count) weeks.push(Math.min(30, count));
  }

  return { moves, workoutsPerWeek: weeks, swappedAway: swapsAway(recent.map((r) => r.s), plan) };
}

/**
 * Plan moves that were traded for another move of the same kind while working
 * out. A move only counts once it had been done before that day: one that was
 * put in the plan later was never swapped away from. Workouts from before this
 * plan, or from before its days were moved, say nothing: a Monday then was
 * another workout.
 */
function swapsAway(recent: WorkoutSession[], plan: HistoryPlan | null | undefined): PlanHistory['swappedAway'] {
  const out = new Map<string, { name: string; times: number }>();
  const seen = new Set<string>();
  const since = Math.max(...[plan?.startedOn, plan?.daysSetOn].map((x) => readTime(x)?.getTime() ?? 0));
  for (const s of recent) {
    const day = s.short || new Date(s.startedAt).getTime() < since ? undefined : plan?.days.find((d) => d.id === s.planDayId);
    const did = new Map(s.sets.map((x) => [exerciseKey(x.exercise), x.exercise]));
    if (day) {
      const planned = new Set(day.exercises.map((e) => exerciseKey(e.name)));
      const extra = [...did].filter(([key]) => !planned.has(key)).map(([, name]) => slotOf(name));
      for (const e of day.exercises) {
        const key = exerciseKey(e.name);
        const slot = slotOf(e.name);
        const name = sendableName(e.name);
        if (did.has(key) || !seen.has(key) || !slot || !name || !extra.includes(slot)) continue;
        out.set(key, { name, times: (out.get(key)?.times ?? 0) + 1 });
      }
    }
    for (const key of did.keys()) seen.add(key);
  }
  return [...out.values()].sort((a, b) => b.times - a.times).slice(0, MAX_SWAPS);
}
