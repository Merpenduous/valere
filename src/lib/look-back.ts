// Val's weekly look-back: three true lines about the week that just ended and
// at most one small change to try. Everything is worked out here from the
// person's own log. Val may put it in warmer words and may pick another of
// the changes the rules allow, but never adds one, and nothing changes
// without a tap. Pure functions, apart from what is kept on the device.
import './local-storage';

import { daysBetween, readTime, weekdayOf } from './days';
import { buildProgressIndex, exerciseKey, liftProgress } from './exercise-progress';
import { lastTwoFeltBad } from './coach';
import { liftDaysMissed } from './missed';
import { alternativesFor, blackoutsOf, DAY_NAMES, mondayOf, replaceExercise, scheduleDays, spread } from './plan';
import { hasRun, withLiftDays } from './run-plan';
import { backAfterBreak, dayDone } from './today';
import type { OnboardingAnswers, PlanDay, PlanExercise, WeeklyPlan, WorkoutSession } from './types';
import { sendableName } from './val-request';

/** One change to try, or `keep`: change nothing, which is the usual answer. */
export type Suggestion =
  | { kind: 'keep' }
  | { kind: 'move_day'; from: number; to: number }
  | { kind: 'fewer_days'; drop: number; days: number }
  | { kind: 'shorter'; minutes: 30 | 45 }
  | { kind: 'swap'; move: string; next: PlanExercise; why: 'hard' | 'skipped' }
  | { kind: 'add_day'; day: number; days: number };

/** What the server is told: counts, move names and yes-or-no facts. No dates, no ids, no notes and no health readings. */
export type WeekFacts = {
  week: 'this' | 'last';
  daysTrained: number;
  planned: number;
  done: number;
  moves: number;
  runs: number;
  shortWorkouts: number;
  gain: { move: string; unit: 'lb' | 'reps' | 'sec'; from: number; to: number } | null;
  trickyDay: number | null;
  movedWorkout: boolean;
  options: (
    | { kind: 'keep' }
    | { kind: 'move_day'; from: number; to: number }
    | { kind: 'fewer_days'; days: number }
    | { kind: 'shorter'; minutes: number }
    | { kind: 'swap'; move: string; to: string; why: 'hard' | 'skipped' }
    | { kind: 'add_day'; day: number }
  )[];
};

export type LookBack = {
  /** Monday of the week looked back on, YYYY-MM-DD. */
  week: string;
  when: 'this' | 'last';
  /** What they did, one gain, and one kind observation. */
  lines: string[];
  /** The changes the rules allow, the rules' own pick first. Always has `keep`. */
  options: Suggestion[];
  /** Nothing was missed and the workouts have not felt bad, so "keep it the same" can say it is working. */
  working: boolean;
  facts: WeekFacts;
};

/** What is remembered on the device. */
export type LookBackState = {
  /** The week whose card was put away. */
  dismissed: string | null;
  /** Suggestions someone said no to, and when. */
  declined: { key: string; at: string }[];
  /** What Val said about a set of facts, so she is asked once and not on every visit. */
  said: { key: string; reply: { message: string; choice: Suggestion['kind'] } } | null;
};

type Input = {
  plan: WeeklyPlan;
  sessions: WorkoutSession[];
  answers: OnboardingAnswers | null | undefined;
  now: Date;
  state: LookBackState;
};

/** The hour on Sunday the card first shows. */
const SUNDAY_FROM = 17;
/** Nothing to look back on for someone who only just started. */
const NEW_DAYS = 3;
/** Weeks a "No thanks" holds for. */
const DECLINED_DAYS = 28;
/** Weeks without a miss before another day is offered, and the most days it goes up to. */
const STEADY_WEEKS = 4;
const MOST_DAYS = 4;

type Done = { s: WorkoutSession; at: Date };
type Week = { offered: PlanDay[]; missed: PlanDay[]; done: Done[] };

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const listDays = (days: number[]) => {
  const names = days.map((d) => DAY_NAMES[d]);
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

// ---------- When it shows ----------

/** The week to look back on: this one from Sunday evening, last week from Monday through Wednesday, and none after that. */
export function lookBackWeek(now: Date): { monday: Date; when: 'this' | 'last' } | null {
  const today = weekdayOf(now);
  const monday = addDays(now, -today);
  if (today === 6) return now.getHours() >= SUNDAY_FROM ? { monday, when: 'this' } : null;
  return today <= 2 ? { monday: addDays(monday, -7), when: 'last' } : null;
}

/** Whether Today greeted them back after a break on any day of the week that holds `now`. One thing at a time: that week is about coming back. */
function comebackWeek(done: Done[], now: Date): boolean {
  for (let back = weekdayOf(now); back >= 0; back--) {
    const morning = addDays(now, -back);
    if (backAfterBreak(done.filter((d) => d.at < morning).map((d) => d.s), morning)) return true;
  }
  return backAfterBreak(done.map((d) => d.s), now);
}

// ---------- The look-back ----------

/**
 * The look-back to show now, or null when there is none: not the right time,
 * put away already, just started, or just back after a break.
 */
export function lookBack({ plan, sessions, answers, now, state }: Input): LookBack | null {
  const at = lookBackWeek(now);
  const liftDays = plan.days.filter((d) => d.exercises.length > 0);
  if (!at || !liftDays.length) return null;
  const week = mondayOf(at.monday);
  if (state.dismissed === week) return null;

  const all: Done[] = sessions
    .flatMap((s) => {
      const t = s.finishedAt ? readTime(s.startedAt) : null;
      return t && t <= now ? [{ s, at: t }] : [];
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!all.length || daysBetween(all[0].at, now) <= NEW_DAYS || comebackWeek(all, now)) return null;
  // On Sunday evening the day may still have a workout on it. It can wait until Monday then.
  if (at.when === 'this' && plan.days.some((d) => d.dayOfWeek === 6 && !dayDone(d, sessions, now, plan))) return null;

  const end = addDays(at.monday, 7);
  const until = all.filter((d) => d.at < end);
  // Weeks before the days were last moved say nothing about the days on the plan now.
  const since = [plan.startedOn, plan.daysSetOn].flatMap((x) => readTime(x) ?? []).sort((a, b) => b.getTime() - a.getTime())[0];
  const asOf: WeeklyPlan = since ? { ...plan, startedOn: since.toISOString() } : plan;
  const weeks: Week[] = Array.from({ length: STEADY_WEEKS }, (_, i) => {
    const monday = addDays(at.monday, -7 * i);
    const next = addDays(monday, 7);
    return {
      ...liftDaysMissed({ plan: asOf, sessions, now: addDays(monday, 6), answers }, 7),
      done: until.filter((d) => d.at >= monday && d.at < next),
    };
  });
  const ctx: Context = { plan, answers: answers ?? null, weeks, until, all, start: at.monday, since: since ?? null, now };

  const here = weeks[0].done;
  const shorts = here.filter((d) => d.s.short).length;
  const moves = new Set(here.flatMap((d) => d.s.sets.map((x) => exerciseKey(x.exercise)))).size;
  const cardio = here.flatMap((d) => d.s.cardio ?? []);
  const runs = cardio.filter((c) => c.run).length;
  const days = new Set(here.map((d) => weekdayOf(d.at))).size;
  const gain = weekGain(ctx);
  const tricky = trickyDay(weeks);
  const moved = weeks[0].offered.some((d) => !weeks[0].missed.includes(d) && !trainedOn(weeks[0], d.dayOfWeek));
  const steady = weeks[0].offered.length > 0 && weeks[0].missed.length === 0;

  // At most one of each kind, so a kind is enough for Val to name the one she picks.
  const options = suggestions(ctx)
    .filter((s) => !isDeclined(state, s, now))
    .filter((s, i, list) => list.findIndex((o) => o.kind === s.kind) === i);
  options.push({ kind: 'keep' });

  const lines = [
    didLine(at.when, days, moves, runs, cardio.length - runs),
    gain?.text ?? otherGain(ctx, here, runs),
    observation({ ctx, days, shorts, tricky, moved, steady }),
  ];
  const facts: WeekFacts = {
    week: at.when,
    daysTrained: days,
    planned: weeks[0].offered.length,
    done: weeks[0].offered.length - weeks[0].missed.length,
    moves,
    runs,
    shortWorkouts: shorts,
    gain: gain?.fact ?? null,
    trickyDay: tricky,
    movedWorkout: moved,
    options: options.flatMap((s) => optionFact(s) ?? []),
  };
  return { week, when: at.when, lines, options, working: steady && !lastTwoFeltBad(until.map((d) => d.s)), facts };
}

// ---------- The three lines ----------

function didLine(when: 'this' | 'last', days: number, moves: number, runs: number, cardio: number): string {
  if (!days) return `No workouts ${when} week, and that’s fine.`;
  const parts = [
    ...(moves ? [moves === 1 ? '1 move' : `${moves} different moves`] : []),
    ...(runs ? [plural(runs, 'run')] : []),
    ...(cardio ? [`${plural(cardio, runs ? 'other cardio session' : 'cardio session')}`] : []),
  ];
  const what = parts.length <= 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `You trained on ${plural(days, 'day')} ${when} week${what ? `: ${what}` : ''}.`;
}

type Gain = { text: string; fact: WeekFacts['gain'] };

/** The biggest step up in weight this week against the last time before it, or else the first move with more reps or a longer hold. */
function weekGain({ plan, until, start, now }: Context): Gain | null {
  const timedNames = plan.days.flatMap((d) => d.exercises.filter((e) => e.timed).map((e) => e.name));
  const index = buildProgressIndex(until.map((d) => d.s), { timedNames });
  let heavier: { by: number; gain: Gain } | null = null;
  let more: Gain | null = null;
  for (const key of index.lifts.keys()) {
    const lift = liftProgress(index, `lift:${key}`, now);
    if (!lift) continue;
    const before = lift.points.filter((p) => new Date(p.at) < start).pop();
    const values = lift.points.filter((p) => new Date(p.at) >= start).map((p) => p.value);
    if (!before || !values.length) continue;
    const to = Math.max(...values);
    const by = to - before.value;
    if (by <= 0) continue;
    const move = sendableName(lift.label);
    const fact = move ? { move, unit: lift.unit, from: before.value, to } : null;
    if (lift.kind === 'weight') {
      // On an assisted machine more weight is more help, so it is not a step up.
      if (/assist/i.test(lift.label) || by <= (heavier?.by ?? 0)) continue;
      heavier = { by, gain: { text: `${lift.label} went from ${before.value} lb to ${to} lb.`, fact } };
    } else {
      more ??= {
        text: lift.kind === 'time' ? `${lift.label}: you held it for ${to} seconds, up from ${before.value}.` : `${lift.label} went from ${before.value} to ${plural(to, 'rep')} in a set.`,
        fact,
      };
    }
  }
  return heavier?.gain ?? more;
}

/** A true good thing for a week where no lift went up. */
function otherGain({ until, start }: Context, here: Done[], runs: number): string {
  const before = until.filter((d) => d.at < start);
  if (!here.length) return `You have ${plural(before.length, 'workout')} behind you, and ${before.length === 1 ? 'it still counts' : 'they still count'}.`;
  if (!before.length) return 'That was your first week. You got started, and that’s the big step.';
  const known = new Set(before.flatMap((d) => d.s.sets.map((x) => exerciseKey(x.exercise))));
  const fresh = new Set(here.flatMap((d) => d.s.sets.map((x) => exerciseKey(x.exercise))).filter((k) => !known.has(k)));
  if (known.size && fresh.size) return `You logged ${plural(fresh.size, 'move')} for the first time.`;
  const sets = here.reduce((n, d) => n + d.s.sets.length, 0);
  if (sets) return `You finished ${plural(sets, 'set')}, and every one is practice.`;
  const minutes = Math.round(here.reduce((n, d) => n + (d.s.cardio ?? []).reduce((m, c) => m + c.durationSec, 0), 0) / 60);
  return minutes > 0 ? `That adds up to ${plural(minutes, 'minute')} of ${runs ? 'running and cardio' : 'cardio'}.` : 'You showed up, and that’s the part that counts.';
}

const trainedOn = (week: Week, dow: number) => week.done.some((d) => d.s.sets.length > 0 && weekdayOf(d.at) === dow);

/** The weekday missed in this week and at least one of the two before it. */
function trickyDay(weeks: Week[]): number | null {
  const counts = (dow: number) => weeks.slice(0, 3).filter((w) => w.missed.some((d) => d.dayOfWeek === dow)).length;
  const worst = [...weeks[0].missed].sort((a, b) => counts(b.dayOfWeek) - counts(a.dayOfWeek))[0];
  return worst && counts(worst.dayOfWeek) >= 2 ? worst.dayOfWeek : null;
}

function observation({ ctx, days, shorts, tricky, moved, steady }: { ctx: Context; days: number; shorts: number; tricky: number | null; moved: boolean; steady: boolean }): string {
  const { plan, weeks } = ctx;
  if (!days) return 'Quiet weeks happen. Your plan is right where you left it.';
  if (shorts) return shorts === 1 ? 'One of your workouts was a short one. Short ones count.' : `${shorts} of your workouts were short ones. Short ones count.`;
  if (tricky !== null) return `${DAY_NAMES[tricky]} looks like a hard day to fit a workout in.`;
  if (moved) return 'You did a planned workout on a different day. That counts just the same.';
  // Runs and cardio-only days are not looked at here, so nothing is claimed about them.
  if (steady) return `You got to every ${plan.days.some((d) => !d.exercises.length || hasRun(d)) ? 'lifting day' : 'workout'} on your plan.`;
  const good = [0, 1, 2, 3, 4, 5, 6].filter((d) => trainedOn(weeks[0], d) && weeks.slice(1, 3).some((w) => trainedOn(w, d))).slice(0, 2);
  if (good.length) return `${listDays(good)} ${good.length === 1 ? 'looks like a good day' : 'look like good days'} for you.`;
  return 'What you did counts, whatever you didn’t get to.';
}

// ---------- One change to try ----------

type Context = {
  plan: WeeklyPlan;
  answers: OnboardingAnswers | null;
  /** The week looked back on first, then the three before it. */
  weeks: Week[];
  /** Everything finished up to the end of that week, oldest first. */
  until: Done[];
  /** The same and what was finished since, so "the last two times" is really the last two. */
  all: Done[];
  start: Date;
  /** When the plan, on its present days, began. */
  since: Date | null;
  now: Date;
};

/** The changes that make sense, the best one first. Usually none. */
function suggestions(ctx: Context): Suggestion[] {
  if (!ctx.answers) return [];
  // A day that is blacked out but still on the plan is moved by whatever changes the days, so no sentence
  // about which days they get would be true. The Plan tab already asks about that day.
  const blocked = blackoutsOf(ctx.answers);
  if (scheduleOf(ctx.plan).some((d) => blocked.includes(d))) return [shorter(ctx), ...swaps(ctx)].filter((s) => s !== null);
  return [moveDay(ctx), shorter(ctx), fewerDays(ctx), ...swaps(ctx), addDay(ctx)].filter((s) => s !== null);
}

const scheduleOf = (plan: WeeklyPlan) => [...new Set(scheduleDays(plan).map((d) => d.dayOfWeek))].sort((a, b) => a - b);
const threeInARow = (days: number[]) => days.some((d) => days.includes(d + 1) && days.includes(d + 2));

/** A day that keeps not happening on its day, when there is another day they really do train on. */
function moveDay({ plan, answers, weeks }: Context): Suggestion | null {
  const recent = weeks.slice(0, 3);
  const schedule = scheduleOf(plan);
  const slips = (dow: number) => recent.filter((w) => w.offered.some((d) => d.dayOfWeek === dow) && !trainedOn(w, dow)).length;
  const froms = weeks[0].offered.map((d) => d.dayOfWeek).filter((d) => !trainedOn(weeks[0], d) && slips(d) >= 2);
  const blocked = blackoutsOf(answers);
  const used = (dow: number) => recent.filter((w) => trainedOn(w, dow)).length;
  const tos = [0, 1, 2, 3, 4, 5, 6].filter((d) => !schedule.includes(d) && !blocked.includes(d) && used(d) >= 2);
  // The closest pair, since that is most likely the day the workout really gets done on.
  const [best] = froms
    .flatMap((from) => tos.map((to) => ({ from, to })))
    .filter(({ from, to }) => threeInARow(schedule) || !threeInARow(schedule.map((x) => (x === from ? to : x))))
    .sort((a, b) => Math.abs(a.from - a.to) - Math.abs(b.from - b.to) || slips(b.from) - slips(a.from));
  return best ? { kind: 'move_day', ...best } : null;
}

/** Most workouts lately were the short version, so plan for the time there is. */
function shorter({ answers, until, start, since }: Context): Suggestion | null {
  const minutes = answers?.minutes;
  if (minutes !== 60 && minutes !== 45) return null;
  const from = addDays(start, -14);
  const lifts = until.filter((d) => d.at >= from && (!since || d.at >= since) && d.s.sets.length > 0);
  const shorts = lifts.filter((d) => d.s.short).length;
  return shorts >= 2 && shorts * 2 >= lifts.length ? { kind: 'shorter', minutes: minutes === 60 ? 45 : 30 } : null;
}

/** Two weeks in a row had a lifting day that did not happen. Never below two days. */
function fewerDays({ plan, weeks }: Context): Suggestion | null {
  const schedule = scheduleOf(plan);
  if (schedule.length < 3 || !weeks[0].missed.length || !weeks[1].missed.length) return null;
  const misses = (dow: number) => weeks.slice(0, 2).filter((w) => w.missed.some((d) => d.dayOfWeek === dow)).length;
  const drop = [...weeks[0].missed].map((d) => d.dayOfWeek).sort((a, b) => misses(b) - misses(a) || b - a)[0];
  return { kind: 'fewer_days', drop, days: schedule.length - 1 };
}

/** Moves that felt hard the last two times, then moves left out of the last two full workouts that had them. */
function swaps({ plan, answers, all, start, since }: Context): Suggestion[] {
  if (!answers) return [];
  const hard: Suggestion[] = [];
  const skipped: Suggestion[] = [];
  const names = new Map(plan.days.flatMap((d) => d.exercises.map((e) => [exerciseKey(e.name), e] as const)));
  for (const [key, move] of names) {
    const has = (d: Done) => d.s.sets.some((x) => exerciseKey(x.exercise) === key);
    const effort = (d: Done) => [...d.s.sets].reverse().find((x) => exerciseKey(x.exercise) === key && x.effort)?.effort;
    const did = all.filter(has).slice(-2);
    const holders = plan.days.filter((d) => d.exercises.some((e) => exerciseKey(e.name) === key));
    const full = all.filter((d) => !d.s.short && d.s.sets.length > 0 && (!since || d.at >= since) && holders.some((h) => h.id === d.s.planDayId)).slice(-2);
    const recent = (pair: Done[]) => pair.length === 2 && pair[1].at >= start && daysBetween(pair[0].at, pair[1].at) <= 21;

    const wasHard = recent(did) && did.every((d) => effort(d) === 'hard');
    // It must have been done before both, or it may simply have joined the plan since.
    const wasSkipped = recent(full) && !full.some(has) && all.some((d) => d.at < full[0].at && has(d));
    if (!wasHard && !wasSkipped) continue;

    const others = holders.flatMap((h) => h.exercises);
    const choices = alternativesFor(move, { ...holders[0], exercises: others }, answers, 8);
    // When they already do something else in its place, that is the one to offer.
    const theirs = wasHard ? undefined : choices.find((c) => full.every((d) => d.s.sets.some((x) => exerciseKey(x.exercise) === exerciseKey(c.name))));
    const next = theirs ?? choices[0];
    if (next) (wasHard ? hard : skipped).push({ kind: 'swap', move: move.name, next, why: wasHard ? 'hard' : 'skipped' });
  }
  return [...hard, ...skipped];
}

/** Four weeks with nothing missed. Not for a running program, where the runs already fill the week. */
function addDay({ plan, answers, weeks, until }: Context): Suggestion | null {
  const schedule = scheduleOf(plan);
  const blocked = blackoutsOf(answers);
  const lifting = plan.days.filter((d) => d.exercises.length > 0 && !blocked.includes(d.dayOfWeek)).length;
  if (answers?.runner || plan.days.some(hasRun) || schedule.length >= MOST_DAYS || lifting < 2) return null;
  if (!weeks.every((w) => w.offered.length === lifting && !w.missed.length) || lastTwoFeltBad(until.map((d) => d.s))) return null;
  const open = [0, 1, 2, 3, 4, 5, 6].filter((d) => !blocked.includes(d));
  // A day that leaves no three in a row, when there is one.
  const apart = open.filter((d) => schedule.includes(d) || !threeInARow([...schedule, d]));
  const day = [apart, open].flatMap((from) => spread(schedule.length + 1, from, schedule).filter((d) => !schedule.includes(d)))[0];
  return day === undefined ? null : { kind: 'add_day', day, days: schedule.length + 1 };
}

/** The same suggestion, said again later, has the same key. */
export function suggestionKey(s: Suggestion): string {
  if (s.kind === 'swap') return `swap:${exerciseKey(s.move)}`;
  return s.kind === 'move_day' ? `move_day:${s.from}` : s.kind;
}

function isDeclined(state: LookBackState, s: Suggestion, now: Date): boolean {
  const key = suggestionKey(s);
  return state.declined.some((d) => {
    const at = readTime(d.at);
    return d.key === key && at !== null && daysBetween(at, now) < DECLINED_DAYS;
  });
}

// ---------- Words for a suggestion ----------

const NUMBER = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
const NUMBER_WORDS = [...NUMBER, 'eight', 'nine', 'ten', 'eleven', 'twelve'];

export type SuggestionWords = { title: string; body: string; /** Said once it is applied. */ done: string };

export function suggestionWords(s: Suggestion, plan: WeeklyPlan, working: boolean): SuggestionWords {
  const schedule = scheduleOf(plan);
  // The days here are lifting days. Someone who also runs has more days than that.
  const runs = plan.days.some(hasRun);
  switch (s.kind) {
    case 'keep':
      return working
        ? { title: 'Keep it the same', body: 'It’s working, so there’s nothing to change.', done: '' }
        : { title: 'Your plan stays as it is', body: 'Just pick up with the next workout.', done: '' };
    case 'move_day':
      return {
        title: `Move ${DAY_NAMES[s.from]} to ${DAY_NAMES[s.to]}?`,
        body: `${DAY_NAMES[s.from]}’s workout hasn’t been landing on ${DAY_NAMES[s.from]}, and you’ve been training on ${DAY_NAMES[s.to]}s. Your workouts stay the same.`,
        done: `Done. You ${runs ? 'lift' : 'train'} on ${listDays(schedule.map((d) => (d === s.from ? s.to : d)).sort((a, b) => a - b))} now.`,
      };
    case 'fewer_days': {
      const left = listDays(schedule.filter((d) => d !== s.drop));
      return {
        title: `Try ${NUMBER[s.days]} ${runs ? 'lifting days' : 'days'} a week?`,
        body: `A lighter week that fits is better than a full one that doesn’t. Val will write new workouts for ${left}. You can add a day back whenever you like.`,
        done: `Done. Your new workouts are on ${left}.`,
      };
    }
    case 'shorter':
      return {
        title: `Try ${s.minutes}-minute workouts?`,
        body: `You’ve been picking the short version a lot lately. Val will write new workouts that fit in about ${s.minutes} minutes.`,
        done: `Done. Your new workouts take about ${s.minutes} minutes.`,
      };
    case 'swap':
      return {
        title: `Swap ${s.move} for ${s.next.name}?`,
        body: `${s.why === 'hard' ? `${s.move} felt hard the last two times.` : `${s.move} got left out of the last two workouts that had it.`} ${s.next.name} does a similar job, and the rest of your plan stays the same.`,
        done: `Done. ${s.next.name} is in your plan now, in place of ${s.move}.`,
      };
    case 'add_day':
      return {
        title: `Add ${DAY_NAMES[s.day]}?`,
        body: `You’ve had four steady weeks. If you’d like more, Val will write new workouts for ${NUMBER[s.days]} days a week. If not, what you’re doing is working.`,
        done: `Done. You have ${NUMBER[s.days]} workouts a week now, with ${DAY_NAMES[s.day]} added.`,
      };
  }
}

// ---------- Applying one ----------

/**
 * What to save when someone taps Apply. `answers` is null when they don't
 * change. `plan` is null when the change needs new workouts: the caller
 * builds them from the answers, like the Plan tab does when the number of
 * days changes.
 */
export function applySuggestion(
  s: Suggestion,
  { plan, answers, sessions, now }: { plan: WeeklyPlan; answers: OnboardingAnswers; sessions: WorkoutSession[]; now: Date },
): { answers: OnboardingAnswers | null; plan: WeeklyPlan | null } {
  const schedule = scheduleOf(plan);
  const onDays = (days: number[]) => withLiftDays(plan, answers, [...days].sort((a, b) => a - b), now, sessions);
  switch (s.kind) {
    case 'keep':
      return { answers: null, plan };
    case 'move_day':
      return onDays(schedule.map((d) => (d === s.from ? s.to : d)));
    case 'fewer_days':
      return onDays(schedule.filter((d) => d !== s.drop));
    case 'add_day':
      return onDays([...schedule, s.day]);
    case 'shorter':
      return { answers: { ...answers, minutes: s.minutes }, plan: null };
    case 'swap': {
      let next = plan;
      for (const day of plan.days) {
        day.exercises.forEach((e, i) => {
          if (exerciseKey(e.name) === exerciseKey(s.move)) next = replaceExercise(next, day.id, i, { ...s.next, sets: e.sets });
        });
      }
      return { answers: null, plan: next };
    }
  }
}

// ---------- Val's own words ----------

function optionFact(s: Suggestion): WeekFacts['options'][number] | null {
  switch (s.kind) {
    case 'fewer_days':
      return { kind: s.kind, days: s.days };
    case 'add_day':
      return { kind: s.kind, day: s.day };
    case 'swap': {
      const move = sendableName(s.move);
      const to = sendableName(s.next.name);
      return move && to ? { kind: s.kind, move, to, why: s.why } : null;
    }
    default:
      return s;
  }
}

/** The same facts give the same key, so Val is only asked again when something changed. */
export function factsKey(facts: WeekFacts): string {
  return JSON.stringify(facts);
}

const MAX_MESSAGE = 600;

/**
 * Val's reply, when it can be trusted, or null: the rule-based words are used
 * then. It must pick something that was on offer, and every number and
 * weekday in it must be one of the facts.
 */
export function readReview(raw: unknown, facts: WeekFacts): { message: string; choice: Suggestion['kind'] } | null {
  const x = (raw ?? {}) as { message?: unknown; choice?: unknown };
  if (typeof x.message !== 'string') return null;
  const message = x.message.replace(/\s*—\s*/g, ', ').replace(/\s+/g, ' ').trim();
  const option = facts.options.find((o) => o.kind === x.choice);
  if (!message || message.length > MAX_MESSAGE || !option) return null;

  // Weekdays are numbers in the facts too, and those must not pass for counts.
  const { gain } = facts;
  const names = [gain?.move, ...(option.kind === 'swap' ? [option.move, option.to] : [])].join(' ');
  const numbers = new Set<number>([
    ...[facts.daysTrained, facts.planned, facts.done, facts.moves, facts.runs, facts.shortWorkouts],
    ...(gain ? [gain.from, gain.to, Math.round((gain.to - gain.from) * 100) / 100] : []),
    ...(option.kind === 'fewer_days' ? [option.days] : option.kind === 'shorter' ? [option.minutes] : []),
    ...(names.match(/\d+(\.\d+)?/g) ?? []).map(Number),
  ]);
  if ((message.match(/\d+(\.\d+)?/g) ?? []).some((n) => !numbers.has(Number(n)))) return null;
  // Written out, a number is held to the same rule. "One" is left alone: it is mostly not a count.
  if (NUMBER_WORDS.some((word, n) => n > 1 && new RegExp(`\\b${word}\\b`, 'i').test(message) && !numbers.has(n))) return null;

  const days = new Set([facts.trickyDay, ...(option.kind === 'move_day' ? [option.from, option.to] : option.kind === 'add_day' ? [option.day] : [])]);
  if (DAY_NAMES.some((name, i) => new RegExp(name, 'i').test(message) && !days.has(i))) return null;
  return { message, choice: option.kind };
}

/** Asks Val about the week. Null when there is no usable reply for any reason (offline, over the limit, or a server without this function yet): the written words are used then. Never throws. */
export async function askForReview(call: (facts: WeekFacts) => Promise<unknown>, facts: WeekFacts): Promise<ReturnType<typeof readReview>> {
  try {
    return readReview(await call(facts), facts);
  } catch {
    return null;
  }
}

// ---------- On this device ----------

/** Starts "valere." so it is wiped with the rest. */
export function lookBackKey(userId: string): string {
  return `valere.lookBack.${userId}`;
}

const KINDS: Suggestion['kind'][] = ['keep', 'move_day', 'fewer_days', 'shorter', 'swap', 'add_day'];
const MAX_DECLINED = 20;

export function loadLookBack(userId: string): LookBackState {
  const empty: LookBackState = { dismissed: null, declined: [], said: null };
  try {
    const x = JSON.parse(localStorage.getItem(lookBackKey(userId)) ?? 'null') as Partial<LookBackState> | null;
    if (!x || typeof x !== 'object') return empty;
    const said = x.said;
    const good = said && typeof said.key === 'string' && typeof said.reply?.message === 'string' && KINDS.includes(said.reply.choice);
    return {
      dismissed: typeof x.dismissed === 'string' ? x.dismissed : null,
      declined: Array.isArray(x.declined) ? x.declined.filter((d) => typeof d?.key === 'string' && typeof d?.at === 'string') : [],
      said: good ? said : null,
    };
  } catch {
    return empty;
  }
}

/** Keeps the state on the device. One that can't save it shows the card again next time. */
export function saveLookBack(userId: string, state: LookBackState): LookBackState {
  try {
    localStorage.setItem(lookBackKey(userId), JSON.stringify(state));
  } catch {
    // Nothing to do.
  }
  return state;
}

/** The state after the card for `week` is answered or put away. `declined` is a suggestion they said no to. */
export function putAway(state: LookBackState, week: string, now: Date, declined?: Suggestion): LookBackState {
  const no = declined && declined.kind !== 'keep' ? [{ key: suggestionKey(declined), at: now.toISOString() }] : [];
  const kept = state.declined.filter((d) => !no.some((n) => n.key === d.key));
  return { dismissed: week, declined: [...kept, ...no].slice(-MAX_DECLINED), said: null };
}
