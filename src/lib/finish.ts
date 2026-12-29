// The screen after a workout: what was done, one true good thing about it,
// what comes next, and now and then a question about how it felt. Pure
// functions only. Anything said here is worked out from the person's own log,
// so nothing is claimed that did not happen.
import { cardioLabel, minutesLabel } from './cardio';
import { buildProgressIndex, cardioId, exerciseKey, liftProgress, RUNNING_ID } from './exercise-progress';
import { DAY_NAMES, mondayOf } from './plan';
import { dayParts, weekParts } from './run-plan';
import type { PlanDay, WeeklyPlan, WorkoutSession } from './types';

const at = (s: WorkoutSession) => new Date(s.startedAt).getTime();
const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
/** Calendar days from one moment to another, in local time. */
const daysBetween = (from: Date, to: Date) => Math.round((midnight(to) - midnight(from)) / (24 * 60 * 60 * 1000));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Finished workouts before this one, newest first. */
function earlier(session: WorkoutSession, sessions: WorkoutSession[]): WorkoutSession[] {
  return sessions
    .filter((s) => s.id !== session.id && s.finishedAt !== null && !Number.isNaN(at(s)) && at(s) <= at(session))
    .sort((a, b) => at(b) - at(a));
}

/** The same, without what was logged on the spot: someone who has logged a walk has still not done their first workout. */
const workoutsBefore = (session: WorkoutSession, sessions: WorkoutSession[]) => earlier(session, sessions).filter((s) => !s.extra);

/** Which workout this is, counting from 1. The history on hand stops at 200, so the count does too. */
export function workoutNumber(session: WorkoutSession, sessions: WorkoutSession[]): number {
  return workoutsBefore(session, sessions).length + 1;
}

// ---------- What was done ----------

/** Longer than this and the workout was paused and picked up later, so the time says nothing. */
const MAX_MINUTES = 180;

/** "4 moves", "12 sets", "38 minutes start to finish", "Treadmill, 12 min". Only what was really logged. */
export function whatWasDone(session: WorkoutSession): string[] {
  const out: string[] = [];
  if (session.sets.length) {
    out.push(plural(new Set(session.sets.map((s) => exerciseKey(s.exercise))).size, 'move'));
    out.push(plural(session.sets.length, 'set'));
    const minutes = session.finishedAt ? Math.round((new Date(session.finishedAt).getTime() - at(session)) / 60000) : NaN;
    if (minutes >= 1 && minutes <= MAX_MINUTES) out.push(`${plural(minutes, 'minute')} start to finish`);
  }
  for (const c of session.cardio ?? []) out.push(`${c.run ? 'Run' : cardioLabel(c)}, ${minutesLabel(c.durationSec)}`);
  return out;
}

// ---------- One good thing ----------

export type WinKind = 'first' | 'back' | 'lift' | 'all_sets' | 'short' | 'week' | 'showed_up';
export type Win = {
  kind: WinKind;
  text: string;
  /** The Progress entry of the lift that went up. */
  progressId?: string;
};

/** Time away that makes coming back the thing to say. */
export const BACK_AFTER_DAYS = 10;

const liftId = (name: string) => `lift:${exerciseKey(name)}`;

/** The biggest step up in weight against the time before, or else the first lift with more reps or a longer hold. */
function liftWin(session: WorkoutSession, before: WorkoutSession[], plan: Pick<WeeklyPlan, 'days'> | null, now: Date): Win | null {
  const timedNames = (plan?.days ?? []).flatMap((d) => d.exercises.filter((e) => e.timed).map((e) => e.name));
  const index = buildProgressIndex([...before, session], { timedNames });
  let heavier: { by: number; win: Win } | null = null;
  let more: Win | null = null;
  for (const id of new Set(session.sets.map((s) => liftId(s.exercise)))) {
    const lift = liftProgress(index, id, now);
    const group = index.lifts.get(id.slice(5));
    if (!lift || !group) continue;
    const here = lift.points.findIndex((p) => p.sessionId === session.id);
    const last = group.counted.filter((p) => p.sessionId !== session.id).at(-1);
    const prev = lift.points[here - 1];
    // Only against the time just before: "than last time" has to be true.
    if (here < 1 || !last || prev.sessionId !== last.sessionId) continue;
    const by = Math.round((lift.points[here].value - prev.value) * 100) / 100;
    const reps = lift.points[here].reps - prev.reps;
    if (lift.kind === 'weight') {
      if (by > 0 && by > (heavier?.by ?? 0)) heavier = { by, win: { kind: 'lift', text: `${lift.label}: ${by} lb more than last time.`, progressId: id } };
      else if (by === 0 && reps > 0) more ??= { kind: 'lift', text: `${lift.label}: ${plural(reps, 'more rep', 'more reps')} at ${prev.value} lb than last time.`, progressId: id };
    } else if (by > 0) {
      const text = lift.kind === 'time' ? `you held it ${plural(by, 'second')} longer than last time.` : `${plural(by, 'more rep', 'more reps')} in a set than last time.`;
      more ??= { kind: 'lift', text: `${lift.label}: ${text}`, progressId: id };
    }
  }
  return heavier?.win ?? more;
}

/**
 * Every set the plan day asked for. A set done on a move that is not on the
 * day was swapped in, so it fills in for one that is missing.
 */
function didAllSets(session: WorkoutSession, day: PlanDay | null): boolean {
  if (!day?.exercises.length || session.short) return false;
  const done = new Map<string, number>();
  // One the person put in the workout as well doesn't stand in for one they left out.
  const added = new Set((session.added ?? []).map(exerciseKey));
  for (const s of session.sets) if (!added.has(exerciseKey(s.exercise))) done.set(exerciseKey(s.exercise), (done.get(exerciseKey(s.exercise)) ?? 0) + 1);
  let missing = 0;
  for (const e of day.exercises) {
    missing += Math.max(0, e.sets - (done.get(exerciseKey(e.name)) ?? 0));
    done.delete(exerciseKey(e.name));
  }
  const swappedIn = [...done.values()].reduce((n, c) => n + c, 0);
  return missing <= swappedIn;
}

/** One good thing to say about this workout. There always is one, and it is always true. */
export function pickWin(session: WorkoutSession, sessions: WorkoutSession[], plan: Pick<WeeklyPlan, 'days'> | null, now: Date): Win {
  const before = earlier(session, sessions);
  if (!workoutsBefore(session, sessions).length) return { kind: 'first', text: 'Your first workout is done. You’ve started.' };
  if (daysBetween(new Date(before[0].startedAt), new Date(session.startedAt)) >= BACK_AFTER_DAYS) {
    return { kind: 'back', text: 'Welcome back. Picking it up again after a break takes something, and you did it.' };
  }
  const lift = liftWin(session, before, plan, now);
  if (lift) return lift;
  const day = plan?.days.find((d) => d.id === session.planDayId) ?? null;
  // Sets, not "the whole workout": the cardio after them may have been skipped.
  if (didAllSets(session, day)) return { kind: 'all_sets', text: `You did every set on the plan: ${session.sets.length} in all.` };
  if (session.short) return { kind: 'short', text: 'You got a workout in on a day with little time. Short ones count.' };

  const all = [session, ...before];
  if (plan) {
    const week = weekParts(plan, all, now);
    if (week.total > 0 && week.done >= week.total) return { kind: 'week', text: 'That’s everything on your plan this week.' };
  }
  const monday = mondayOf(now);
  const days = new Set(all.filter((s) => mondayOf(new Date(s.startedAt)) === monday).map((s) => new Date(s.startedAt).toDateString())).size;
  if (days >= 2) return { kind: 'week', text: `You’ve trained on ${days} days this week.` };
  return { kind: 'showed_up', text: 'You showed up today and got it done.' };
}

/** The Progress entry to open from here: the lift that went up, else the first lift, else the cardio. */
export function progressPickFor(session: WorkoutSession, win: Win): { id: string; label: string } | null {
  const lift = session.sets.find((s) => liftId(s.exercise) === win.progressId) ?? session.sets[0];
  if (lift) return { id: liftId(lift.exercise), label: lift.exercise };
  const cardio = session.cardio?.[0];
  if (!cardio) return null;
  return cardio.run ? { id: RUNNING_ID, label: 'your running' } : { id: cardioId(cardio), label: cardioLabel(cardio) };
}

// ---------- What comes next ----------

/** Nothing left to do for this plan day this week. */
function dayDone(day: PlanDay, plan: Pick<WeeklyPlan, 'days'>, sessions: WorkoutSession[], now: Date): boolean {
  const parts = dayParts(day, sessions, now, plan);
  if (parts.lifts !== null || parts.run !== null) return parts.lifts !== false && parts.run !== false;
  const week = mondayOf(now);
  return sessions.some((s) => s.finishedAt !== null && s.planDayId === day.id && mondayOf(new Date(s.startedAt)) === week);
}

/** The next training day after today, skipping days already done early this week. */
export function nextUp(plan: Pick<WeeklyPlan, 'days'> | null, sessions: WorkoutSession[], now: Date): { when: string; title: string } | null {
  if (!plan) return null;
  const today = (now.getDay() + 6) % 7;
  for (let ahead = 1; ahead <= 7; ahead++) {
    const dow = (today + ahead) % 7;
    const day = plan.days.find((d) => d.dayOfWeek === dow);
    // Past Sunday it is a new week, with nothing done in it yet.
    if (!day || (today + ahead <= 6 && dayDone(day, plan, sessions, now))) continue;
    const name = DAY_NAMES[dow];
    return { when: ahead === 1 ? 'Tomorrow' : ahead === 7 ? `Next ${name}` : name, title: day.title };
  }
  return null;
}

// ---------- The first few workouts ----------

const EARLY_LINES = [
  'The first few weeks are meant to feel easy. You’re learning the moves, and that’s the whole job for now.',
  'If it felt light, that’s on purpose. The weight goes up as the moves get familiar.',
  'Still early days, and easy is right. Good form now makes everything after it simpler.',
];

/** A word on why it feels easy, for the first three workouts. */
export function earlyLine(workoutNo: number): string | null {
  return EARLY_LINES[workoutNo - 1] ?? null;
}

// ---------- How it felt ----------

/** The history on hand stops here, so the count stops too. */
const COUNT_STOPS_AT = 200;

/**
 * Ask after the first workout and then after every third one. Once the count
 * can't go any higher, the workout's own id decides, still one in three.
 */
export function asksFeel(workoutNo: number, sessionId: string): boolean {
  if (workoutNo < COUNT_STOPS_AT) return workoutNo % 3 === 1;
  return [...sessionId].reduce((n, c) => n + c.charCodeAt(0), 0) % 3 === 0;
}
