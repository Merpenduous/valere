// What the Today screen shows, and in what order. Kept apart from the screen
// so every mix (first day, missed day, back after a break, rest day, run day)
// can be tested without drawing anything.
import { COMEBACK_DAYS } from './coach';
import { daysBetween, readTime, weekdayOf } from './days';
import { missedDay, type SkippedDays } from './missed';
import { mondayOf, todaysDay } from './plan';
import { dayParts, hasRun } from './run-plan';
import type { Goal, OnboardingAnswers, PlanDay, WeeklyPlan, WorkoutSession } from './types';

export type TodayCard =
  /** Back after a break: one warm card, with the start button for `day`. */
  | { kind: 'comeback'; day: PlanDay; freshWeek: boolean }
  /** An earlier workout this week that is still there to do. Compact when today has a workout of its own. */
  | { kind: 'missed'; day: PlanDay; compact: boolean }
  /** The way in to the first-day guide, until a first workout is finished. */
  | { kind: 'firstDay' }
  /** Nothing on the plan today. `did` is a workout from another day that was done today. */
  | { kind: 'rest'; did: PlanDay | null; next: PlanDay }
  /**
   * A workout. `early` when it is a later day's, `nextWeek` when that day is
   * in the coming week (so what was done this week says nothing about it), and
   * `startAbove` when a card above already has its start button.
   */
  | { kind: 'day'; day: PlanDay; early: boolean; nextWeek: boolean; startAbove: boolean }
  /** The plan has no days on it. */
  | { kind: 'empty' };

export type TodayView = {
  cards: TodayCard[];
  /** Offer "Log cardio" here. On a training day it lives on the Plan tab only. */
  logCardio: boolean;
};

type Input = {
  plan: WeeklyPlan;
  sessions: WorkoutSession[];
  now: Date;
  answers?: Pick<OnboardingAnswers, 'blackoutDays'> | null;
  skipped?: SkippedDays | null;
};

/** Whether a plan day is done this week: each part of it on a day with a run, or anything logged for it on any other day. */
export function dayDone(day: PlanDay, sessions: WorkoutSession[], now: Date, plan: Pick<WeeklyPlan, 'days'>): boolean {
  if (hasRun(day)) {
    const parts = dayParts(day, sessions, now, plan);
    return parts.run === true && parts.lifts !== false;
  }
  const week = mondayOf(now);
  return sessions.some((s) => s.finishedAt && s.planDayId === day.id && mondayOf(new Date(s.startedAt)) === week);
}

/** True when the last finished workout of any kind was 10 or more days ago. False for someone who has never finished one. */
export function backAfterBreak(sessions: WorkoutSession[], now: Date): boolean {
  const days = sessions.flatMap((s) => {
    const at = s.finishedAt ? readTime(s.startedAt) : null;
    return at ? [daysBetween(at, now)] : [];
  });
  return days.length > 0 && Math.min(...days) >= COMEBACK_DAYS;
}

/** The next plan day after today: the first one left this week that isn't done yet, or else the first of next week. */
function nextUp(plan: WeeklyPlan, sessions: WorkoutSession[], now: Date): { day: PlanDay; nextWeek: boolean } | null {
  const days = [...plan.days].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  if (!days.length) return null;
  const later = days.find((d) => d.dayOfWeek > weekdayOf(now) && !dayDone(d, sessions, now, plan));
  return later ? { day: later, nextWeek: false } : { day: days[0], nextWeek: true };
}

/** The workout of another day that was done today, if there was one. */
function doneTodayFrom(plan: WeeklyPlan, sessions: WorkoutSession[], now: Date): PlanDay | null {
  const today = sessions.filter((s) => {
    const at = s.finishedAt ? readTime(s.startedAt) : null;
    return at !== null && daysBetween(at, now) === 0;
  });
  return plan.days.find((d) => d.dayOfWeek !== weekdayOf(now) && today.some((s) => s.planDayId === d.id)) ?? null;
}

/**
 * The cards on Today, top to bottom.
 *
 * - Someone back after a break gets the comeback card and nothing about
 *   missed days.
 * - A missed workout leads on a rest day. On a training day today's own
 *   workout leads, and the missed one is a small card under it. It is not
 *   offered on a day they already trained.
 */
export function todayCards({ plan, sessions, now, answers, skipped }: Input): TodayView {
  const next = nextUp(plan, sessions, now);
  if (!next) return { cards: [{ kind: 'empty' }], logCardio: true };
  const pick = todaysDay(plan, now);
  const today = pick?.isToday ? pick.day : null;
  const day: Extract<TodayCard, { kind: 'day' }> = today
    ? { kind: 'day', day: today, early: false, nextWeek: false, startAbove: false }
    : { kind: 'day', day: next.day, early: true, nextWeek: next.nextWeek, startAbove: false };
  const logCardio = !today;

  if (backAfterBreak(sessions, now)) {
    return { cards: [{ kind: 'comeback', day: day.day, freshWeek: weekdayOf(now) === 0 }, { ...day, startAbove: true }], logCardio };
  }

  const did = doneTodayFrom(plan, sessions, now);
  const trainedToday = did !== null || (today !== null && today.exercises.length > 0 && dayParts(today, sessions, now, plan).lifts === true);
  const missed = trainedToday ? null : missedDay({ plan, sessions, now, answers, skipped });
  const cards: TodayCard[] = [];
  if (missed && !today) cards.push({ kind: 'missed', day: missed, compact: false });
  if (!sessions.some((s) => s.finishedAt)) cards.push({ kind: 'firstDay' });
  if (!today && !missed) cards.push({ kind: 'rest', did, next: day.day });
  // Late in the week the next day can be the missed one again, a week on. One card for it is enough.
  if (!(missed && !today && missed.id === day.day.id)) cards.push(day);
  if (missed && today) cards.push({ kind: 'missed', day: missed, compact: true });
  return { cards, logCardio };
}

/**
 * Whether there is room for one line about Val's look-back, which itself is on
 * the Plan tab. Not next to a missed workout, a comeback or a first day:
 * those are the one thing to see.
 */
export function roomForLookBack(view: TodayView): boolean {
  return view.cards.every((c) => c.kind === 'day' || c.kind === 'rest');
}

/** The workout the screen is leading with, for a start button that sits outside the cards. */
export function leadingDay(view: TodayView): PlanDay | null {
  for (const c of view.cards) if (c.kind === 'comeback' || c.kind === 'missed' || c.kind === 'day') return c.day;
  return null;
}

// ---------- The comeback card's words ----------

const GOAL_WORDS: Record<Goal, string> = {
  strength: 'get stronger',
  muscle: 'build muscle',
  fat_loss: 'lose fat',
  health: 'feel healthier',
  event: 'train for something you care about',
};
const MAX_NOTE = 140;

/** Why they started: their own words when they gave some, otherwise the goals they picked. Null when there is neither. */
export function whyLine(answers: Pick<OnboardingAnswers, 'goals' | 'goalNote'> | null | undefined): string | null {
  const note = (answers?.goalNote ?? '').replace(/\s+/g, ' ').trim();
  if (note) {
    const words = note.length > MAX_NOTE ? `${note.slice(0, MAX_NOTE).trimEnd()}…` : /[.!?…]$/.test(note) ? note : `${note}.`;
    return `When you started, you told Val: “${words}” That is still a good reason.`;
  }
  const goals = (answers?.goals ?? []).flatMap((g) => GOAL_WORDS[g] ?? []);
  return goals.length ? `You started this to ${goals.slice(0, 2).join(' and ')}. That is still a good reason.` : null;
}

/** The comeback card. Nothing in it counts the days away, and weights only come up when the day has lifts. */
export function comebackWords(
  freshWeek: boolean,
  answers: Pick<OnboardingAnswers, 'goals' | 'goalNote'> | null | undefined,
  lifts: boolean,
): { title: string; lines: string[] } {
  const why = whyLine(answers);
  return {
    title: freshWeek ? 'A fresh week' : 'Good to see you',
    lines: [
      freshWeek ? 'It’s Monday, a good day to pick this back up.' : 'Your plan is right here, and today is a good day to pick it back up.',
      ...(why ? [why] : []),
      // Modest on purpose: one study had people regain in about five weeks what a ten-week break cost them.
      lifts
        ? 'Strength usually comes back faster than it was first built. Val picks today’s weights with your time away in mind.'
        : 'Start easy and see how it feels.',
    ],
  };
}
