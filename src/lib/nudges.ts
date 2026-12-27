// "Time to train" nudges between people in the same group, and planning a
// workout together. A nudge is always there when the other person opens
// Valere. Their phone alerts them as well only if they turned that on (see
// push-token), and nobody is told who did, so the screens promise only the first.
import './local-storage';

import { daysBetween, readTime, weekdayOf } from './days';
import { DAY_NAMES } from './plan';
import type { PlanDay, WeeklyPlan, WorkoutSession } from './types';

/** A nudge someone in one of your groups sent you. */
export type Nudge = {
  id: string;
  groupId: string;
  from: string;
  /** The sender's name in the group. */
  name: string;
  /** ISO time it was sent. */
  at: string;
};

/** Nudges older than this are not shown. */
export const NUDGE_DAYS = 3;

/** The moment nudges still count from. */
export function nudgesSince(now: Date): Date {
  const d = new Date(now);
  d.setDate(d.getDate() - NUDGE_DAYS);
  return d;
}

/** The nudges to show someone: sent to them in the last few days, only the newest from each person, newest first. */
export function newestPerSender<T extends { from: string; to: string; at: string }>(all: T[], me: string, now: Date): T[] {
  const since = nudgesSince(now).getTime();
  const seen = new Set<string>();
  return all
    .filter((n) => n.to === me && n.from !== me && Date.parse(n.at) >= since)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .filter((n) => !seen.has(n.from) && seen.add(n.from));
}

/** The nudges still worth showing on Today: not put away, and no workout finished since they came. None on a day already trained. */
export function openNudges(nudges: Nudge[], sessions: WorkoutSession[], dismissed: string[], now: Date): Nudge[] {
  const done = sessions.flatMap((s) => readTime(s.finishedAt) ?? []);
  if (done.some((d) => daysBetween(d, now) === 0)) return [];
  return nudges.filter((n) => !dismissed.includes(n.id) && !done.some((d) => d.getTime() >= Date.parse(n.at)));
}

/** "Sam says it’s time to train", for however many people sent one. */
export function nudgeTitle(nudges: Pick<Nudge, 'name'>[]): string {
  const names = nudges.map((n) => n.name.trim().split(/\s+/)[0] || 'Your partner');
  if (names.length === 1) return `${names[0]} says it’s time to train`;
  if (names.length === 2) return `${names[0]} and ${names[1]} say it’s time to train`;
  return `${names[0]} and ${names.length - 1} others say it’s time to train`;
}

/**
 * Whether a partner could use a nudge: they trained fewer times this week
 * than the part of the week already gone would have on it. Only full days
 * gone by count, so nobody is nudged on a Monday, and someone who plans three
 * workouts is not nudged before Thursday. Never on a day they trained.
 */
export function couldUseNudge(m: { workoutsThisWeek: number; plannedThisWeek: number; lastWorkoutAt: string | null }, now: Date): boolean {
  const last = readTime(m.lastWorkoutAt);
  if (last && daysBetween(last, now) === 0) return false;
  return m.workoutsThisWeek < Math.floor((m.plannedThisWeek * weekdayOf(now)) / 7);
}

// ---------- On this device ----------

/** Nudges already put away. Starts "valere." so it is wiped with the rest. */
export function dismissedKey(userId: string): string {
  return `valere.nudgesSeen.${userId}`;
}
/** Who was nudged from this phone today. */
export function nudgedKey(userId: string): string {
  return `valere.nudgedToday.${userId}`;
}

const MAX_KEPT = 50;
const dateKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : []);

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Nothing to do: it is only remembered until the app closes.
  }
}

export function loadDismissed(userId: string): string[] {
  return strings(readJson(dismissedKey(userId)));
}

/** Put nudges away. Returns the full list, saved or not. */
export function dismissNudges(userId: string, ids: string[], current: string[] = loadDismissed(userId)): string[] {
  const next = [...new Set([...current, ...ids])].slice(-MAX_KEPT);
  writeJson(dismissedKey(userId), next);
  return next;
}

/** The people nudged from this phone today. One nudge a day per person is plenty. */
export function nudgedToday(userId: string, now: Date): string[] {
  const x = readJson(nudgedKey(userId)) as { day?: unknown; to?: unknown } | null;
  return x && x.day === dateKey(now) ? strings(x.to) : [];
}

export function rememberNudged(userId: string, to: string, now: Date): string[] {
  const next = [...new Set([...nudgedToday(userId, now), to])];
  writeJson(nudgedKey(userId), { day: dateKey(now), to: next });
  return next;
}

// ---------- Training together ----------

/** The next day with lifts on the plan and how many days off it is, starting today unless they already trained. */
export function nextTrainingDay(plan: Pick<WeeklyPlan, 'days'> | null | undefined, now: Date, trainedToday: boolean): { day: PlanDay; inDays: number } | null {
  const today = weekdayOf(now);
  const lifting = (plan?.days ?? []).filter((d) => d.exercises.length > 0);
  const days = (lifting.length ? lifting : (plan?.days ?? []))
    .map((day) => ({ day, inDays: (day.dayOfWeek - today + 7) % 7 }))
    .map((x) => (x.inDays === 0 && trainedToday ? { ...x, inDays: 7 } : x))
    .sort((a, b) => a.inDays - b.inDays);
  return days[0] ?? null;
}

/** What "Plan a workout together" puts in the share sheet. They can change it before it goes. */
export function trainTogetherMessage(plan: Pick<WeeklyPlan, 'days'> | null | undefined, now: Date, trainedToday: boolean): string {
  const next = nextTrainingDay(plan, now, trainedToday);
  if (!next) return 'Want to train together this week? Tell me a day that works for you.';
  const name = DAY_NAMES[next.day.dayOfWeek];
  const when = next.inDays === 0 ? 'today' : next.inDays === 1 ? 'tomorrow' : next.inDays === 7 ? `next ${name}` : `on ${name}`;
  return `Want to train together ${when}? It’s a workout day for me and it would be good to have you there. What time works for you?`;
}
