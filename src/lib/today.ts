// What the Today screen says, worked out from the plan and the workout log.
//
// A beginner opens the app on all sorts of days: the day they set up, a day
// with a workout on it, the day after one they skipped, a rest day, or weeks
// after they last trained. Each gets its own plain message and one clear thing
// to do. Nothing here scolds: a missed day is offered again, never counted
// against anyone.
import './local-storage';

import { LAYOFF_DAYS } from './coach';
import { mondayOf, scheduleDays, todaysDay } from './plan';
import type { PlanDay, PlanExercise, WeeklyPlan, WorkoutSession } from './types';

/** Days without a workout before the app treats the person as coming back. The same gap after which Val starts weights lighter. */
export const LONG_BREAK_DAYS = LAYOFF_DAYS;

const DAY_MS = 24 * 60 * 60 * 1000;

export type TodayKind =
  /** Never finished a workout. */
  | 'first'
  /** Has trained before, but not for two weeks or more. */
  | 'back'
  /** A workout is on the plan today and is still to do. */
  | 'today'
  /** Today's workout is finished. */
  | 'done'
  /** Nothing planned today, and an earlier workout this week was not done. */
  | 'missed'
  /** Nothing planned today and nothing to catch up on. */
  | 'rest'
  /** The plan has no days. */
  | 'empty';

export type TodayView = {
  kind: TodayKind;
  /** The workout the screen offers, or null when there is none. */
  day: PlanDay | null;
  /** `day` is the one planned for today. */
  isToday: boolean;
  /** An earlier lifting day this week that was not done, when `day` is a different one. */
  missed: PlanDay | null;
  /** The workout after `day`: what "next up" names on a finished or rest day. */
  next: PlanDay | null;
  /** Whole days since the last finished workout, or null when there is none. */
  daysAway: number | null;
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const finished = (s: WorkoutSession) => s.finishedAt !== null;

/** The plan day after `day` in the week, going round to the first day of next week. */
function dayAfter(plan: WeeklyPlan, day: PlanDay): PlanDay | null {
  const days = [...plan.days].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  if (days.length < 2) return null;
  return days.find((d) => d.dayOfWeek > day.dayOfWeek) ?? days[0];
}

/**
 * What Today shows. `skipped` are plan day ids the person chose to let go this
 * week (see `loadSkipped`), so they are not offered again.
 */
export function todayView(plan: WeeklyPlan | null | undefined, sessions: WorkoutSession[], now = new Date(), skipped: string[] = []): TodayView {
  const none: TodayView = { kind: 'empty', day: null, isToday: false, missed: null, next: null, daysAway: null };
  if (!plan?.days.length) return none;
  const pick = todaysDay(plan, now);
  if (!pick) return none;

  const done = sessions.filter(finished);
  const dow = (now.getDay() + 6) % 7;
  const thisWeek = mondayOf(now);
  const weekStartMs = startOfDay(now) - dow * DAY_MS;
  const doneIds = new Set(done.filter((s) => mondayOf(new Date(s.startedAt)) === thisWeek).map((s) => s.planDayId));
  const todays = pick.isToday ? pick.day : null;

  const firstAt = done.length ? Math.min(...done.map((s) => Date.parse(s.startedAt))) : null;
  const lastAt = done.length ? Math.max(...done.map((s) => Date.parse(s.startedAt))) : null;
  const daysAway = lastAt === null ? null : Math.max(0, Math.round((startOfDay(now) - startOfDay(new Date(lastAt))) / DAY_MS));

  // Lifting days earlier this week that were not done. Runs have their own catch-up in the running program.
  const open = scheduleDays(plan)
    .filter((d) => d.exercises.length > 0 && d.dayOfWeek < dow && !doneIds.has(d.id) && !skipped.includes(d.id))
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  // A day only counts as missed if the person was already training when it came round.
  const missed = open.find((d) => firstAt !== null && firstAt < weekStartMs + d.dayOfWeek * DAY_MS + DAY_MS) ?? null;

  if (firstAt === null) {
    // Start with the earliest workout of the week that is still open, so the first one is the A day.
    const day = todays ?? open[0] ?? pick.day;
    return { kind: 'first', day, isToday: day === todays, missed: null, next: dayAfter(plan, day), daysAway: null };
  }
  if (daysAway !== null && daysAway >= LONG_BREAK_DAYS) {
    const day = todays ?? open[0] ?? pick.day;
    return { kind: 'back', day, isToday: day === todays, missed: null, next: dayAfter(plan, day), daysAway };
  }
  if (todays) {
    const isDone = doneIds.has(todays.id);
    return { kind: isDone ? 'done' : 'today', day: todays, isToday: true, missed: isDone ? null : missed, next: dayAfter(plan, todays), daysAway };
  }
  if (missed) return { kind: 'missed', day: missed, isToday: false, missed: null, next: pick.day, daysAway };
  return { kind: 'rest', day: pick.day, isToday: false, missed: null, next: pick.day, daysAway };
}

/** "2 weeks", "3 weeks", "2 months": how long a break was, in round words. */
export function awayLabel(days: number): string {
  if (days < 60) {
    const weeks = Math.max(2, Math.round(days / 7));
    return `${weeks} weeks`;
  }
  const months = Math.round(days / 30);
  return months >= 12 ? 'a year or more' : `${months} months`;
}

// ---------- The short version ----------

/** How many moves and sets the short version keeps. */
export const SHORT_MOVES = 3;
export const SHORT_SETS = 2;

/** True when a shorter version of the day would actually be shorter. */
export function canShorten(day: Pick<PlanDay, 'exercises'>): boolean {
  return day.exercises.length > SHORT_MOVES || day.exercises.some((e) => e.sets > SHORT_SETS);
}

/**
 * The same day cut down for a busy day: its first three moves, two sets each.
 * Plans lead with the big moves (legs, a push, a pull), so the first three
 * still train the whole body. It keeps the day's id, so finishing it ticks
 * the day off like the full workout does.
 */
export function shortVersion(day: PlanDay): PlanDay {
  const exercises: PlanExercise[] = day.exercises.slice(0, SHORT_MOVES).map((e) => ({ ...e, sets: Math.min(e.sets, SHORT_SETS) }));
  return { ...day, exercises, cardio: undefined };
}

/** About how long a workout takes, in minutes, for "about 25 min" labels. Rounded to 5. */
export function roughMinutes(day: Pick<PlanDay, 'exercises' | 'cardio'>): number {
  const sets = day.exercises.reduce((n, e) => n + e.sets, 0);
  // A set and its rest is about two and a half minutes, plus a minute to set up each move.
  const lifting = sets * 2.5 + day.exercises.length;
  const cardio = (day.cardio ?? []).reduce((n, c) => n + (c.minutes || 0), 0);
  return Math.max(5, Math.round((lifting + cardio) / 5) * 5);
}

// ---------- Workouts let go for the week ----------

type Skipped = { week: string; dayIds: string[] };

const skipKey = (userId: string) => `valere.skipped.${userId}`;

/** Plan day ids the person let go this week. Kept on this device, and forgotten when the week ends. */
export function loadSkipped(userId: string, now = new Date()): string[] {
  try {
    const raw = localStorage.getItem(skipKey(userId));
    const s = raw ? (JSON.parse(raw) as Partial<Skipped>) : null;
    if (!s || s.week !== mondayOf(now) || !Array.isArray(s.dayIds)) return [];
    return s.dayIds.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

/** Let one workout go for this week, so Today stops offering it. */
export function skipDay(userId: string, dayId: string, now = new Date()): void {
  try {
    const dayIds = [...new Set([...loadSkipped(userId, now), dayId])];
    localStorage.setItem(skipKey(userId), JSON.stringify({ week: mondayOf(now), dayIds } satisfies Skipped));
  } catch {
    // Storage full or unavailable: the workout is simply offered again.
  }
}
