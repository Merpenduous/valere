// The finish screen: what to say the moment a workout is saved. A few true
// numbers, what got better against the person's own log, and what comes next.
import { DAY_NAMES, mondayOf } from './plan';
import type { PlanDay, WeeklyPlan, WorkoutSession } from './types';

export type FinishSummary = {
  /** This is the first workout the person has ever finished. */
  firstEver: boolean;
  /** How many workouts they have finished, this one included. */
  count: number;
  sets: number;
  exercises: number;
  /** Whole minutes from start to finish, at least 1. Null when the workout has no end time. */
  minutes: number | null;
  /** Workouts finished this week, this one included, and how many the plan has. */
  week: { done: number; planned: number };
  /** Up to three things that beat the log, e.g. "Goblet squat: 25 lb, up 5 lb". */
  wins: string[];
  /** The big line at the top. */
  title: string;
  /** One or two plain sentences under it. */
  message: string;
  /** The next workout on the plan, or null when the plan has only this one. */
  next: { day: PlanDay; label: string } | null;
};

const finished = (s: WorkoutSession) => s.finishedAt !== null;
const key = (name: string) => name.trim().toLowerCase();
const isWorkout = (s: WorkoutSession) => s.sets.length > 0 || s.planDayId !== null;

type Best = { name: string; weight: number | null; reps: number };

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

/** "tomorrow", "Wednesday", "next Monday": when a plan day comes round, counted from `now`. */
export function whenLabel(dayOfWeek: number, now = new Date()): string {
  const dow = (now.getDay() + 6) % 7;
  const ahead = (dayOfWeek - dow + 7) % 7;
  if (ahead === 1) return 'tomorrow';
  if (ahead === 0) return `next ${DAY_NAMES[dayOfWeek]}`;
  return dayOfWeek < dow ? `next ${DAY_NAMES[dayOfWeek]}` : DAY_NAMES[dayOfWeek];
}

/**
 * Everything the finish screen shows for `session`. `sessions` is the person's
 * log (it may or may not hold `session` already).
 */
export function finishSummary(session: WorkoutSession, sessions: WorkoutSession[], plan: WeeklyPlan | null | undefined, now = new Date()): FinishSummary {
  const others = sessions.filter((s) => finished(s) && s.id !== session.id);
  const earlier = others.filter((s) => s.startedAt < session.startedAt);
  const count = others.length + 1;
  const firstEver = others.length === 0;

  const startMs = Date.parse(session.startedAt);
  const endMs = session.finishedAt ? Date.parse(session.finishedAt) : NaN;
  const minutes = Number.isFinite(endMs) && Number.isFinite(startMs) && endMs >= startMs ? Math.max(1, Math.round((endMs - startMs) / 60000)) : null;
  const exercises = new Set(session.sets.map((s) => key(s.exercise))).size;

  const thisWeek = mondayOf(now);
  const weekDone = others.filter((s) => isWorkout(s) && mondayOf(new Date(s.startedAt)) === thisWeek && s.id !== session.id).length + 1;
  const planned = plan?.days.length ?? 0;

  const timed = new Set((plan?.days ?? []).flatMap((d) => d.exercises.filter((e) => e.timed).map((e) => key(e.name))));
  const then = bests(earlier);
  const gains: { text: string; size: number }[] = [];
  for (const [k, b] of bests([session])) {
    const prev = then.get(k);
    if (!prev) continue;
    if (b.weight !== null && prev.weight !== null && b.weight > prev.weight) {
      const up = Math.round((b.weight - prev.weight) * 10) / 10;
      gains.push({ text: `${b.name}: ${b.weight} lb, up ${up} lb`, size: up / Math.max(prev.weight, 1) });
    } else if (b.weight === prev.weight && b.reps > prev.reps) {
      const more = b.reps - prev.reps;
      const unit = timed.has(k) ? 'seconds' : more === 1 ? 'rep' : 'reps';
      gains.push({ text: `${b.name}: ${more} more ${unit} than your best`, size: more / Math.max(prev.reps, 1) / 2 });
    }
  }
  const wins = gains
    .sort((a, b) => b.size - a.size)
    .slice(0, 3)
    .map((g) => g.text);

  // What is next: the plan day after this one, going round to next week.
  let next: FinishSummary['next'] = null;
  const days = [...(plan?.days ?? [])].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  if (days.length > 1) {
    const dow = (now.getDay() + 6) % 7;
    const mine = days.find((d) => d.id === session.planDayId);
    const from = Math.max(dow, mine?.dayOfWeek ?? dow);
    const day = days.find((d) => d.dayOfWeek > from) ?? days[0];
    next = { day, label: whenLabel(day.dayOfWeek, now) };
  }

  const weekFull = planned > 0 && weekDone >= planned;
  const title = firstEver ? 'First workout done' : weekFull ? 'That’s the week done' : 'Workout done';
  const message = firstEver
    ? 'That was the hard one: starting. Next time you already know the moves, and Val has your numbers to work from.'
    : wins.length
      ? 'You beat your own log today. That is what progress looks like: a little more than last time.'
      : weekFull
        ? `Every workout on your plan this week, finished. That makes ${count} in all.`
        : `That makes ${count} workout${count === 1 ? '' : 's'} in all. Showing up is the part that counts.`;

  return { firstEver, count, sets: session.sets.length, exercises, minutes, week: { done: weekDone, planned }, wins, title, message, next };
}
