// A lifting day that went by earlier this week and was not done. It stays put:
// Today offers it again, once, with no counting and no pile of debts. Runs are
// not part of this, they have their own rules in run-plan and run-program.
import './local-storage';

import { storeChanged } from './changes';
import { COMEBACK_DAYS } from './coach';
import { dateInWeek, daysBetween, readTime, weekdayOf } from './days';
import { blackoutsOf, mondayOf } from './plan';
import { hasRun } from './run-plan';
import type { OnboardingAnswers, PlanDay, WeeklyPlan, WorkoutSession } from './types';

/** The plan days someone chose to skip in one week. Kept on the device only. */
export type SkippedDays = { week: string; days: string[] };

type Input = {
  plan: WeeklyPlan;
  sessions: WorkoutSession[];
  now: Date;
  answers?: Pick<OnboardingAnswers, 'blackoutDays'> | null;
  skipped?: SkippedDays | null;
};

/** Finished workouts of the week that holds `now`, oldest first. */
function finishedThisWeek(sessions: WorkoutSession[], now: Date): WorkoutSession[] {
  const week = mondayOf(now);
  return sessions
    .filter((s) => {
      const at = readTime(s.startedAt);
      return s.finishedAt !== null && at !== null && mondayOf(at) === week;
    })
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/**
 * Whether the lifts of a day were done this week, on whatever day they were
 * done. On a day that also has a run only sets count, since the run is ticked
 * off on its own; otherwise anything logged for the day counts, as on Today.
 */
function liftsLogged(day: PlanDay, week: WorkoutSession[]): boolean {
  return week.some((s) => s.planDayId === day.id && (!hasRun(day) || s.sets.length > 0));
}

/**
 * The past days covered by workouts that don't name a day on this plan: ones
 * logged with partners or brought in from a file, and ones done before the
 * training days were moved. Each covers one day: the plan day on the date it
 * was done, or else the earliest day still open. Without this, someone who
 * lifted with a friend on Monday would be told Monday is still waiting.
 */
function coveredByOthers(plan: WeeklyPlan, week: WorkoutSession[], open: PlanDay[], today: number): Set<string> {
  const ids = new Set(plan.days.map((d) => d.id));
  const covered = new Set<string>();
  for (const s of week) {
    if (!s.sets.length || (s.planDayId !== null && ids.has(s.planDayId))) continue;
    const on = weekdayOf(new Date(s.startedAt));
    // It was today's own workout, logged another way: it says nothing about an earlier day.
    if (on === today && plan.days.some((d) => d.dayOfWeek === today && d.exercises.length > 0 && !liftsLogged(d, week))) continue;
    const day = open.find((d) => d.dayOfWeek === on && !covered.has(d.id)) ?? open.find((d) => !covered.has(d.id));
    if (day) covered.add(day.id);
  }
  return covered;
}

/** Whether the workouts were really on offer that day: never true for a day before the plan began. */
function planHadBegun(plan: WeeklyPlan, date: Date, sessions: WorkoutSession[], now: Date): boolean {
  const started = readTime(plan.startedOn);
  if (started) return daysBetween(started, date) >= 0;
  // Older plans don't say when they began, so it takes some other sign that the person was training by then.
  if (plan.weekStart < mondayOf(now)) return true;
  return sessions.some((s) => {
    const at = readTime(s.startedAt);
    return s.finishedAt !== null && at !== null && daysBetween(at, date) > 0;
  });
}

/** Whether the day fell in a long stretch without training. Someone who just came back is not handed the days they were away for. */
function duringBreak(date: Date, sessions: WorkoutSession[]): boolean {
  let before: Date | null = null;
  let after: Date | null = null;
  for (const s of sessions) {
    const at = s.finishedAt ? readTime(s.startedAt) : null;
    if (!at) continue;
    if (daysBetween(date, at) < 0) {
      if (!before || at > before) before = at;
    } else if (!after || at < after) after = at;
  }
  return before !== null && after !== null && daysBetween(before, after) >= COMEBACK_DAYS;
}

/**
 * The lifting days of the week that holds `now` that come before weekday
 * `before` and were really on offer, and which of them nothing was logged
 * for. `before` is 7 for a week that is over.
 */
export function liftDaysMissed({ plan, sessions, now, answers }: Omit<Input, 'skipped'>, before = weekdayOf(now)): { offered: PlanDay[]; missed: PlanDay[] } {
  const blackouts = blackoutsOf(answers);
  const week = finishedThisWeek(sessions, now);
  const offered = plan.days
    .filter((d) => d.exercises.length > 0 && d.dayOfWeek < before && !blackouts.includes(d.dayOfWeek))
    .filter((d) => {
      const date = dateInWeek(d.dayOfWeek, now);
      return planHadBegun(plan, date, sessions, now) && !duringBreak(date, sessions);
    })
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  const open = offered.filter((d) => !liftsLogged(d, week));
  const covered = coveredByOthers(plan, week, open, before);
  return { offered, missed: open.filter((d) => !covered.has(d.id)) };
}

/** Every lifting day earlier this week that nothing finished covers, earliest first. Skipped ones are still in it. */
export function missedDays(input: Omit<Input, 'skipped'>): PlanDay[] {
  return liftDaysMissed(input).missed;
}

/**
 * The missed workout to offer today, or null. A lifting day earlier this week
 * is missed when nothing finished was logged for it. Only the latest one is
 * ever offered, and once that one is skipped none of the older ones takes its
 * place.
 */
export function missedDay({ skipped, ...input }: Input): PlanDay | null {
  const latest = liftDaysMissed(input).missed.pop() ?? null;
  if (!latest) return null;
  return skipped?.week === mondayOf(input.now) && skipped.days.includes(latest.id) ? null : latest;
}

// ---------- Skipping ----------

/** Where skipped days are kept on the device, one per person. Starts "valere." so it is wiped with the rest. */
export function skippedKey(userId: string): string {
  return `valere.skippedDays.${userId}`;
}

/** The days skipped lately, or null when there are none or storage can't be read. */
export function loadSkipped(userId: string): SkippedDays | null {
  try {
    const raw = JSON.parse(localStorage.getItem(skippedKey(userId)) ?? 'null') as Partial<SkippedDays> | null;
    if (!raw || typeof raw.week !== 'string' || !Array.isArray(raw.days)) return null;
    return { week: raw.week, days: raw.days.filter((d): d is string => typeof d === 'string') };
  } catch {
    return null;
  }
}

/** Skip one plan day for the week that holds `now`. Last week's skips are dropped. Returns what is skipped now, saved or not. */
export function skipDay(userId: string, dayId: string, now: Date, current: SkippedDays | null): SkippedDays {
  const week = mondayOf(now);
  const days = current?.week === week ? current.days : [];
  const next = { week, days: days.includes(dayId) ? days : [...days, dayId] };
  try {
    localStorage.setItem(skippedKey(userId), JSON.stringify(next));
  } catch {
    // A device that can't save it shows the card again next time.
  }
  storeChanged('choices');
  return next;
}
