// What the Today screen shows: today's workout (or none), and a page for each
// workout coming up, to swipe to. Kept apart from the screen so every mix
// (first day, missed day, back after a break, rest day, run day, a workout put
// on a day by hand) can be tested without drawing anything.
import { COMEBACK_DAYS } from './coach';
import { daysBetween, readTime, weekdayOf } from './days';
import type { ExtraDay } from './extra-day';
import { missedDay, type SkippedDays } from './missed';
import { DAY_NAMES, mondayOf } from './plan';
import { dayParts, hasRun } from './run-plan';
import { dateKey } from './sleep';
import type { Goal, OnboardingAnswers, PlanDay, WeeklyPlan, WorkoutSession } from './types';

/** One page of Today: a date, and the workout on it. */
export type DayPage = {
  /** The date, as YYYY-MM-DD. */
  date: string;
  /** Days from now: 0 is today, 1 tomorrow. */
  ahead: number;
  /** The workout. Null only for today, when there is nothing on it. */
  day: PlanDay | null;
  /** Put on this date by hand. Its own day on the plan is another one. */
  extra: boolean;
  /** The date is in a coming week, so what was logged this week says nothing about it. */
  nextWeek: boolean;
};

export type TodayView = {
  /** Today first, then each workout coming up. Never empty. */
  pages: DayPage[];
  /** Back after a break of ten days or more. */
  comeback: { freshWeek: boolean } | null;
  /** An earlier workout this week that is still there to do. */
  missed: PlanDay | null;
  /** Nobody has finished a workout yet: offer the first-day guide. */
  firstDay: boolean;
  /** A workout from another day that was done today. */
  did: PlanDay | null;
  /** The plan has no workouts on it. */
  empty: boolean;
};

type Input = {
  plan: WeeklyPlan;
  sessions: WorkoutSession[];
  now: Date;
  answers?: Pick<OnboardingAnswers, 'blackoutDays'> | null;
  skipped?: SkippedDays | null;
  extras?: ExtraDay[];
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

/** The workout of another day that was done today, if there was one. */
function doneTodayFrom(plan: WeeklyPlan, sessions: WorkoutSession[], now: Date): PlanDay | null {
  const today = sessions.filter((s) => {
    const at = s.finishedAt ? readTime(s.startedAt) : null;
    return at !== null && daysBetween(at, now) === 0;
  });
  return plan.days.find((d) => d.dayOfWeek !== weekdayOf(now) && today.some((s) => s.planDayId === d.id)) ?? null;
}

function addDays(now: Date, ahead: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead);
}

/** How far ahead the pages go: every other weekday once. */
const DAYS_AHEAD = 6;

/**
 * Today, then each workout coming up in the next six days. Rest days have no
 * page, so one swipe always lands on a workout. A workout already done this
 * week is left out, and so is one that was put on another date this week. With
 * a single workout on the plan, next week's is the page after today.
 */
function pagesFor({ plan, sessions, now, extras = [] }: Input): DayPage[] {
  const today = weekdayOf(now);
  const page = (ahead: number): DayPage => {
    const date = addDays(now, ahead);
    const key = dateKey(date);
    const own = plan.days.find((d) => d.dayOfWeek === (today + ahead) % 7) ?? null;
    const nextWeek = today + ahead > 6;
    if (own) return { date: key, ahead, day: own, extra: false, nextWeek };
    const put = extras.find((e) => e.date === key);
    const day = put ? (plan.days.find((d) => d.id === put.dayId) ?? null) : null;
    return { date: key, ahead, day, extra: day !== null, nextWeek };
  };
  const first = page(0);
  const onOtherDate = (p: DayPage) =>
    !p.extra && Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => page(i)).some((q) => q.extra && q.day?.id === p.day?.id && q.nextWeek === p.nextWeek);
  // One put there by hand stays, done already this week or not: they asked for it.
  const wanted = (p: DayPage) => p.day !== null && (p.extra || (!(!p.nextWeek && dayDone(p.day, sessions, now, plan)) && !onOtherDate(p)));
  const later = Array.from({ length: DAYS_AHEAD }, (_, i) => page(i + 1)).filter(wanted);
  return [first, ...(later.length ? later : [page(DAYS_AHEAD + 1)].filter(wanted))];
}

/**
 * What to show. Someone back after a break gets a warm word and nothing about
 * missed days. A missed workout is not offered on a day they already trained,
 * or once it has been put on a day of its own.
 */
export function todayView(input: Input): TodayView {
  const { plan, sessions, now, answers, skipped } = input;
  const pages = pagesFor(input);
  const today = pages[0].day;
  const comeback = plan.days.length > 0 && backAfterBreak(sessions, now) ? { freshWeek: weekdayOf(now) === 0 } : null;
  const did = doneTodayFrom(plan, sessions, now);
  const trained = did !== null || (today !== null && today.exercises.length > 0 && dayParts(today, sessions, now, plan).lifts === true);
  const missed = trained || comeback ? null : missedDay({ plan, sessions, now, answers, skipped });
  const placed = missed !== null && pages.some((p) => p.extra && p.day?.id === missed.id && !p.nextWeek);
  return {
    pages,
    comeback,
    missed: placed ? null : missed,
    firstDay: !sessions.some((s) => s.finishedAt),
    did,
    empty: plan.days.length === 0,
  };
}

/** "Today", "Tomorrow", or the weekday and date. */
export function pageName(page: DayPage): string {
  if (page.ahead === 0) return 'Today';
  if (page.ahead === 1) return 'Tomorrow';
  const [y, m, d] = page.date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

/** A workout someone could do on a day with nothing on it. */
export type Choice = { day: PlanDay; note: string };

/**
 * The workouts to offer for `date`, the most useful first: the next one coming
 * up, then any missed this week, then the rest. Runs-only days are left out
 * when there is anything else, since runs are placed by the running program.
 */
export function choicesFor(view: TodayView, plan: WeeklyPlan, sessions: WorkoutSession[], now: Date, date: string): Choice[] {
  const sameWeek = mondayOf(new Date(`${date}T12:00:00`)) === mondayOf(now);
  const coming = view.pages.filter((p) => p.ahead > 0 && p.day && !p.extra).map((p) => p.day!.id);
  const rank = (d: PlanDay) => (coming.includes(d.id) ? coming.indexOf(d.id) : 10 + d.dayOfWeek);
  const done = (d: PlanDay) => sameWeek && dayDone(d, sessions, now, plan);
  const lifting = plan.days.filter((d) => d.exercises.length > 0);
  return [...(lifting.length ? lifting : plan.days)]
    .sort((a, b) => Number(done(a)) - Number(done(b)) || rank(a) - rank(b))
    .map((day) => ({ day, note: done(day) ? `Done this week` : `${DAY_NAMES[day.dayOfWeek]}’s workout` }));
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
