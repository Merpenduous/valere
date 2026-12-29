// Val's per-person load coaching: how much to lift today on each exercise,
// and how fast to add weight from here. Works from the person's own history
// (top weight, reps hit, how hard it felt) and a few facts about them (age,
// experience, goals, sore spots), so a 14 year old, a 45 year old and a
// 70 year old doing the same squat get different numbers and a different pace.
import { daysBetween } from './days';
import type { Effort, Experience, Goal, Limitation, LoggedSet, WorkoutSession } from './types';

/** The few facts Val needs to pace someone. Shared with groups they share workouts with, so a shared phone can coach them too. */
export type CoachProfile = {
  birthYear?: number | null;
  experience?: Experience;
  goals?: Goal[];
  limitations?: Limitation[];
};

export type Suggestion = {
  /** Weight to load today, or null for bodyweight. */
  weightLb: number | null;
  /** Reps (or seconds for timed holds) to aim for on each set. */
  reps: number;
  /** One or two plain sentences on why, shown under the exercise. */
  reason: string;
  /** How Val will progress this lift from here, e.g. "Add 5 lb every week while it feels Just right." */
  plan: string;
  /** What changed against last time. */
  change: 'start' | 'up' | 'hold' | 'down' | 'deload' | 'comeback';
};

export type Progression = {
  /** Pounds to add each time, or reps for bodyweight moves. */
  step: number;
  /** Minimum days between increases. */
  everyDays: number;
  unit: 'lb' | 'reps' | 'sec';
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const MIN_BIRTH_YEAR = 1920;

export function ageFrom(birthYear: number | null | undefined, now = new Date()): number | null {
  if (!birthYear || !Number.isFinite(birthYear)) return null;
  const age = now.getFullYear() - birthYear;
  return age >= 5 && age <= 110 ? age : null;
}

/**
 * Old enough for one-rep max math: a test, or an estimate. A birth year alone
 * can be a year too old, so 18 only counts once the whole year has gone by. No
 * birth year is a no.
 */
export function adultByYear(birthYear: number | null | undefined, now = new Date()): boolean {
  return (ageFrom(birthYear, now) ?? 0) > 18;
}

/** A typed birth year, or null if it isn't a sensible one. */
export function parseBirthYear(raw: string, now = new Date()): number | null {
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < MIN_BIRTH_YEAR || n > now.getFullYear() - 8) return null;
  return n;
}

export type LiftKind = 'lower' | 'upper' | 'small';

const SMALL = /curl|raise|fly|flye|extension|kickback|pushdown|shrug|face pull|wrist|calf|reverse fly|pec deck|abduct|adduct/i;
const LOWER = /squat|deadlift|leg press|hip thrust|lunge|step-?up|split squat|hinge|good morning|glute|swing|hack|leg curl|rdl/i;
/** Moves that load each sore spot. */
export const AREA: Record<Limitation, RegExp> = {
  knees: /squat|lunge|step-?up|leg press|leg extension|hack|split/i,
  back: /deadlift|rdl|good morning|row|hinge|swing|back extension/i,
  shoulders: /press|bench|push-?up|dip|overhead|raise|fly|pull-?up|chin-?up/i,
};

export function liftKind(exercise: string): LiftKind {
  if (SMALL.test(exercise) && !/leg curl/i.test(exercise)) return 'small';
  if (LOWER.test(exercise)) return 'lower';
  return 'upper';
}

function roundTo(n: number, inc: number): number {
  return Math.round(n / inc) * inc;
}

/**
 * How big a jump and how often, for this person on this lift.
 *  - Lower-body lifts move in 10 lb jumps, upper body in 5, small arm and
 *    shoulder moves in 2.5. A jump is never more than about 10% of the load.
 *  - New lifters can add weight almost every session; the pace slows after
 *    a few months on the lift, with age, and for sore spots.
 *  - Teens and people 55 and up take half-size jumps.
 */
export function progressionFor(
  profile: CoachProfile | null,
  exercise: string,
  weightLb: number | null,
  opts: { timed?: boolean; weeksOnLift?: number; now?: Date } = {},
): Progression {
  const age = ageFrom(profile?.birthYear, opts.now);
  const exp = profile?.experience ?? 'tried';
  const sore = (profile?.limitations ?? []).some((l) => AREA[l].test(exercise));

  // Days between increases.
  let every = exp === 'new' ? 3 : exp === 'returning' ? 3 : 5;
  if ((opts.weeksOnLift ?? 0) >= 12) every = Math.max(every, 7);
  if ((opts.weeksOnLift ?? 0) >= 26) every = Math.max(every, 14);
  if (age !== null) {
    if (age < 18) every = Math.max(every, 7);
    else if (age >= 65) every = Math.max(every, 14);
    else if (age >= 55) every = Math.max(every, 10);
    else if (age >= 40) every = Math.max(every, 7);
  }
  const goals = profile?.goals ?? [];
  if (goals.length && goals.every((g) => g === 'health' || g === 'fat_loss')) every = Math.round(every * 1.5);
  if (sore) every += 7;

  if (weightLb === null) {
    // Bodyweight: add reps (or seconds) instead.
    return { step: opts.timed ? 5 : 1, everyDays: every, unit: opts.timed ? 'sec' : 'reps' };
  }

  const kind = liftKind(exercise);
  let step = kind === 'lower' ? 10 : kind === 'upper' ? 5 : 2.5;
  if (age !== null && (age < 18 || age >= 55)) step /= 2;
  if (sore) step /= 2;
  if (exp === 'new' && kind === 'lower' && weightLb < 60) step = Math.min(step, 5);
  // Keep a jump under ~10% of the load, so a 15 lb dumbbell doesn't go to 25.
  step = Math.min(step, Math.max(2.5, roundTo(weightLb * 0.1, 2.5)));
  step = Math.max(2.5, roundTo(step, 2.5));
  return { step, everyDays: every, unit: 'lb' };
}

/** "each workout", "each week", "every 2 weeks"... */
export function paceWord(days: number): string {
  if (days <= 3) return 'each workout';
  if (days <= 7) return 'each week';
  if (days <= 10) return 'every 10 days';
  return `every ${Math.round(days / 7)} weeks`;
}

function paceText(p: Progression): string {
  const what = p.unit === 'lb' ? `${p.step} lb` : `${p.step} ${p.unit === 'sec' ? 'seconds' : p.step === 1 ? 'rep' : 'reps'}`;
  const when = paceWord(p.everyDays);
  return `Add ${what} ${when} while every set feels Just right.`;
}

function startScale(age: number | null, exp: Experience | undefined): { scale: number; why: string } {
  if (age !== null && age < 16) return { scale: 0.7, why: ' (lighter while you learn the move)' };
  if (age !== null && age >= 65) return { scale: 0.75, why: ' (a gentle start for your age)' };
  if (age !== null && age >= 55) return { scale: 0.85, why: ' (a gentle start for your age)' };
  if (exp === 'returning') return { scale: 1, why: '' };
  return { scale: 1, why: '' };
}

type Past = { at: number; top: number | null; reps: number[]; effort: Effort | null; target: number };

/** One entry per finished workout that had this exercise, newest first. */
function pastSessions(sessions: WorkoutSession[], exercise: string, target: number): Past[] {
  const key = exercise.trim().toLowerCase();
  return sessions
    .filter((s) => s.finishedAt !== null)
    .map((s) => ({ s, sets: s.sets.filter((x) => x.exercise.trim().toLowerCase() === key) }))
    .filter(({ sets }) => sets.length > 0)
    .sort((a, b) => b.s.startedAt.localeCompare(a.s.startedAt))
    .map(({ s, sets }) => {
      const weighted = sets.filter((x) => x.weightLb !== null);
      const top = weighted.length ? Math.max(...weighted.map((x) => x.weightLb as number)) : null;
      const working: LoggedSet[] = top === null ? sets : weighted.filter((x) => x.weightLb === top);
      return {
        at: Date.parse(s.startedAt),
        top,
        reps: working.map((x) => x.reps),
        effort: [...sets].reverse().find((x) => x.effort)?.effort ?? null,
        target,
      };
    });
}

// ---------- Coming back after time away ----------
//
// How long is a break, and how much lighter to start again. These numbers are
// Val's own cautious judgment, not taken from a study: a light first workout
// back costs a session or two, and a heavy one can cost a sore week or worse.

/** This many days without a workout, or without one exercise, counts as a break. */
export const COMEBACK_DAYS = 10;
/** From three weeks the first weight back is about 10% lighter, and from six weeks about 20%. */
const LIGHTER_DAYS = 21;
const LIGHTEST_DAYS = 42;
/** A comeback is over after this many workouts with the exercise, wherever the weight got to. */
const REBUILD_WORKOUTS = 6;

/** The longest stretch without any training between two moments, in days. */
function longestBreak(sessions: WorkoutSession[], from: number, now: Date): number {
  const times = sessions
    .filter((s) => s.finishedAt !== null)
    .map((s) => Date.parse(s.startedAt))
    .filter((t) => t > from && t <= now.getTime())
    .sort((a, b) => a - b);
  let longest = 0;
  let last = from;
  for (const t of [...times, now.getTime()]) {
    longest = Math.max(longest, daysBetween(new Date(last), new Date(t)));
    last = t;
  }
  return longest;
}

/** "12 days", "5 weeks", "3 months": how long a break was, in the words a friend would use. */
function breakWords(days: number): string {
  if (days < LIGHTER_DAYS) return `${days} days`;
  if (days < 63) return `${Math.floor(days / 7)} weeks`;
  if (days < 365) return `${Math.floor(days / 30)} months`;
  return 'more than a year';
}

type Comeback = {
  /** Share of the last weight to start from: 1, 0.9 or 0.8. */
  factor: number;
  /** "Welcome back. It has been 5 weeks", or a plainer line for someone who only left this one exercise out. */
  line: string;
};

/**
 * Whether today is a first time back on this exercise, and how much lighter to
 * start. Null when it is not: the normal rules then decide.
 *
 * Someone who kept training but left this exercise out for a while has not
 * lost much, so they start one level less light. And when an exercise simply
 * comes around every couple of weeks for them, that is their rhythm, not a
 * break. Holding it every time would mean its weight never goes up.
 */
function comebackFor(sessions: WorkoutSession[], past: Past[], now: Date): Comeback | null {
  const days = daysBetween(new Date(past[0].at), now);
  if (!(days >= COMEBACK_DAYS)) return null;
  // Running or cycling keeps someone fit, but it does not hold on to a lift, so only workouts with sets count here.
  const keptTraining = longestBreak(sessions.filter((s) => s.sets.length > 0), past[0].at, now) < COMEBACK_DAYS;
  const away = longestBreak(sessions, past[0].at, now);
  if (keptTraining && days < LIGHTER_DAYS && past[1] && daysBetween(new Date(past[1].at), new Date(past[0].at)) >= COMEBACK_DAYS) return null;
  const level = (days >= LIGHTEST_DAYS ? 2 : days >= LIGHTER_DAYS ? 1 : 0) - (keptTraining ? 1 : 0);
  return {
    factor: level >= 2 ? 0.8 : level === 1 ? 0.9 : 1,
    // "It has been 6 weeks" is about them, not this exercise. Someone who trained in the middle of those weeks was not away for them.
    line: away >= COMEBACK_DAYS && days - away < 7 ? `Welcome back. It has been ${breakWords(away)}` : `You last did this one ${breakWords(days)} ago`,
  };
}

/** A workout with the exercise that did not go well. Bodyweight reps are not judged, since a comeback may ask for fewer than the plan does. */
function struggled(p: Past): boolean {
  return p.top === null ? p.effort === 'hard' : rough(p);
}

/** Whether there was a real break between a workout and the one before it. */
function brokeBetween(newer: Past, older: Past, days: number): boolean {
  return daysBetween(new Date(older.at), new Date(newer.at)) >= days;
}

/**
 * The climb back after a break of three weeks or more: the level to get back
 * to, when the workouts since the break have all gone fine and are still
 * short of it. Null when there is nothing to climb back to, or when one of
 * them was a struggle: then the normal rules take over from where they are.
 */
function climbingBackTo(past: Past[], level: (p: Past) => number | null, roundBy: number): number | null {
  const last = level(past[0]);
  if (last === null) return null;
  for (let i = 0; i + 1 < past.length && i < REBUILD_WORKOUTS; i++) {
    if (level(past[i]) === null || struggled(past[i])) return null;
    if (!brokeBetween(past[i], past[i + 1], LIGHTER_DAYS)) continue;
    const before = level(past[i + 1]);
    if (before === null) return null;
    // A level they were struggling with before the break is not one to hurry back to.
    const goal = struggled(past[i + 1]) ? roundTo(before * 0.9, roundBy) : before;
    return goal > last ? goal : null;
  }
  return null;
}

/**
 * The latest lifting workout felt bad, and so did the one before it that was
 * asked about, so nothing gets heavier today. The question only comes up every
 * third workout, so the ones in between have no answer and are looked past. A
 * walk, a run or a few push-ups logged since says nothing about the lifts.
 */
export function lastTwoFeltBad(sessions: WorkoutSession[]): boolean {
  const lifts = sessions.filter((s) => s.finishedAt !== null && s.sets.length > 0 && !s.extra).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  if (lifts[0]?.feel !== 'bad') return false;
  return lifts.slice(1).find((s) => s.feel)?.feel === 'bad';
}

/** Hit every rep at the working weight, and it wasn't a grind. */
function solid(p: Past): boolean {
  return p.effort !== 'hard' && p.reps.length > 0 && Math.min(...p.reps) >= p.target;
}
function rough(p: Past): boolean {
  return p.effort === 'hard' || (p.reps.length > 0 && Math.min(...p.reps) < p.target - 1);
}

/**
 * Every rep was hit but nobody said how it felt. One quiet workout is not a
 * reason to add weight: wait for an answer, or for a second full workout at it.
 */
function unsure(past: Past[]): boolean {
  if (past[0].effort !== null) return false;
  const before = past[1];
  return !before || before.top !== past[0].top || !solid(before) || brokeBetween(past[0], before, LIGHTER_DAYS);
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * What to lift today on one exercise, and the pace from here.
 *
 * - First time: the plan's starting weight, a little lighter for teens and
 *   people 55 and up.
 * - Felt easy: add one step now, whatever the calendar says.
 * - Just right with every rep hit: add one step once enough days have passed
 *   since the last jump (see progressionFor); otherwise hold. With no answer
 *   on how it felt, that takes two full workouts at the weight (see `unsure`).
 * - Felt hard or missed reps: hold, or drop a step if reps fell well short.
 * - Two rough workouts in a row: back off about 10% and build again.
 * - 10 days or more since the last time: never up. The same weight, about 10%
 *   lighter from three weeks, about 20% from six (see `comebackFor`). Each
 *   good workout after that takes a bigger step back toward the old weight,
 *   without waiting for the calendar, so it takes two or three. One with no
 *   answer on how it felt holds, as above.
 * - The last workout felt bad, and so did the one asked about before it: nothing goes up today.
 */
export function suggestLoad(
  sessions: WorkoutSession[],
  exercise: string,
  plan: { startWeightLb: number | null; reps: number; timed?: boolean } | null,
  profile: CoachProfile | null,
  now = new Date(),
): Suggestion {
  const timed = plan?.timed;
  const age = ageFrom(profile?.birthYear, now);
  // Without a plan, the rep goal is whatever they did last time.
  const target = plan?.reps ?? Math.max(...pastSessions(sessions, exercise, 0)[0]?.reps ?? [10], 1);
  const past = pastSessions(sessions, exercise, target);

  if (!past.length) {
    const start = plan?.startWeightLb ?? null;
    if (start === null) {
      const p = progressionFor(profile, exercise, null, { timed, now });
      return {
        weightLb: null,
        reps: target,
        change: 'start',
        reason: 'Bodyweight. Focus on smooth, controlled reps.',
        plan: paceText(p),
      };
    }
    // A move of their own that nobody has given a weight: Val doesn't know it, so it isn't guessed at.
    if (start === 0) {
      return {
        weightLb: 0,
        reps: target,
        change: 'start',
        reason: 'First time. Type a weight you could do a few extra reps with.',
        plan: 'It fills in here next time.',
      };
    }
    const { scale, why } = startScale(age, profile?.experience);
    const w = Math.max(2.5, roundTo(start * scale, 2.5));
    const p = progressionFor(profile, exercise, w, { now });
    return {
      weightLb: w,
      reps: target,
      change: 'start',
      reason: `First time: start at ${w} lb${why} and focus on form.`,
      plan: paceText(p),
    };
  }

  const last = past[0];
  const comeback = comebackFor(sessions, past, now);
  const tired = lastTwoFeltBad(sessions);
  const weeksOnLift = (now.getTime() - past[past.length - 1].at) / (7 * DAY_MS);

  // Bodyweight: progress reps (or seconds) instead of load.
  if (last.top === null) {
    const p = progressionFor(profile, exercise, null, { timed, weeksOnLift, now });
    const best = Math.max(...last.reps, 0);
    const unit = timed ? 'sec' : 'reps';
    // When did they first reach today's rep count?
    let since = last.at;
    for (const [i, x] of past.entries()) {
      if (x.top !== null || Math.max(...x.reps, 0) < best) break;
      if (i > 0 && brokeBetween(past[i - 1], x, LIGHTER_DAYS)) break;
      since = x.at;
    }
    const due = now.getTime() - since >= p.everyDays * DAY_MS;
    const base = Math.max(target, best);
    const floor = timed ? 5 : 1;
    if (comeback) {
      const asked = best > 0 ? best : target;
      const reps = comeback.factor === 1 ? asked : Math.min(asked, Math.max(floor, roundTo(asked * comeback.factor, floor)));
      return {
        weightLb: null,
        reps,
        change: 'comeback',
        reason: `${comeback.line}, so ${reps < asked ? 'start with' : 'stay at'} ${reps} ${unit} and see how it feels.`,
        plan: reps < asked ? `If it feels good, Val brings you back up to ${asked} over the next few workouts.` : paceText(p),
      };
    }
    // Back from a long break: up toward the old count each time it goes well.
    const goal = climbingBackTo(past, (x) => (x.top === null ? Math.max(...x.reps, 0) : null), floor);
    if (goal !== null && !tired && Math.min(...last.reps) >= best && !unsure(past)) {
      const next = Math.min(goal, best + Math.max(p.step, Math.ceil((goal * 0.1) / floor) * floor));
      return {
        weightLb: null,
        reps: next,
        change: 'up',
        reason: `Last time: ${best} ${unit}, and it went well. Go for ${next} today.`,
        plan: next < goal ? `You are on your way back to ${goal}.` : paceText(p),
      };
    }
    if (!tired && (last.effort === 'easy' || (solid({ ...last, target: base }) && due && !unsure(past)))) {
      const next = base + p.step;
      return { weightLb: null, reps: next, change: 'up', reason: `Last time: ${best} ${unit}. Go for ${next} today.`, plan: paceText(p) };
    }
    return {
      weightLb: null,
      reps: base,
      change: 'hold',
      reason:
        tired && best >= target
          ? `You haven’t enjoyed your workouts much lately, so stay at ${best} ${unit} today. More can wait.`
          : `Last time: ${best} ${unit}. Match it with clean form today.`,
      plan: paceText(p),
    };
  }

  const top = last.top;
  const p = progressionFor(profile, exercise, top, { weeksOnLift, now });
  const lastLine = `Last time: ${last.reps.length} × ${Math.min(...last.reps)} at ${top} lb`;
  const plan_ = paceText(p);

  // Two rough sessions in a row at this weight. A rough day before a break and a rusty one after it are not "in a row".
  const twoRough = past.length >= 2 && rough(past[0]) && rough(past[1]) && !brokeBetween(past[0], past[1], COMEBACK_DAYS);
  const fellShort = rough(last) && Math.min(...last.reps) < target - 1;

  // First time back after a break: never heavier, and lighter the longer it was.
  if (comeback) {
    const rested = comeback.factor === 1 ? top : Math.max(2.5, roundTo(top * comeback.factor, 2.5));
    // If they were struggling when they stopped, start no higher than the next workout would have been.
    const eased = twoRough ? roundTo(top * 0.9, 2.5) : fellShort ? top - p.step : top;
    const w = Math.min(top, rested, Math.max(2.5, eased));
    return {
      weightLb: w,
      reps: target,
      change: 'comeback',
      reason: `${comeback.line}, so ${w < top ? 'start' : 'stay'} at ${w} lb and see how it feels.`,
      plan: w < top && eased === top ? `If it feels good, Val brings you back up to ${top} lb over the next few workouts.` : plan_,
    };
  }

  // Two rough sessions in a row: back off and rebuild.
  if (twoRough) {
    const w = Math.max(2.5, roundTo(top * 0.9, 2.5));
    return {
      weightLb: w,
      reps: target,
      change: 'deload',
      reason: `${lastLine}. Two tough workouts in a row, so back off to ${w} lb and build up again.`,
      plan: plan_,
    };
  }

  if (last.effort === 'hard' || rough(last)) {
    if (fellShort) {
      const w = Math.max(2.5, top - p.step);
      return {
        weightLb: w,
        reps: target,
        change: 'down',
        reason: `${lastLine}, short of ${target}. Drop to ${w} lb and own every rep.`,
        plan: plan_,
      };
    }
    return {
      weightLb: top,
      reps: target,
      change: 'hold',
      reason: `${lastLine}, and it felt hard. Stay at ${top} lb until it feels Just right.`,
      plan: plan_,
    };
  }

  const hitAll = Math.min(...last.reps) >= target;

  if (tired && hitAll) {
    return {
      weightLb: top,
      reps: target,
      change: 'hold',
      reason: `${lastLine}. You haven’t enjoyed your workouts much lately, so stay at ${top} lb today. More weight can wait.`,
      plan: plan_,
    };
  }

  // Back from a long break: up toward the old weight each time it goes well, without waiting for the calendar.
  const goal = hitAll ? climbingBackTo(past, (x) => x.top, 2.5) : null;
  if (goal !== null && !unsure(past)) {
    // A tenth of the old weight, but never a big jump from what they lifted last time: someone may have come back far lighter than Val asked.
    const tenth = (n: number) => Math.ceil((n * 0.1) / 2.5) * 2.5;
    const w = Math.min(goal, top + Math.max(p.step, Math.min(tenth(goal), tenth(top * 1.25))));
    return {
      weightLb: w,
      reps: target,
      change: 'up',
      reason: `${lastLine}, and it went well. Try ${w} lb today.`,
      plan: w < goal ? `You are on your way back to ${goal} lb.` : plan_,
    };
  }

  // When did they first lift this weight (in the current run at it)? A long
  // break starts the clock again, so weight lifted before it is not a reason to go up the week they return.
  let since = last.at;
  for (const [i, x] of past.entries()) {
    if (x.top === null || x.top < top) break;
    if (i > 0 && brokeBetween(past[i - 1], x, LIGHTER_DAYS)) break;
    since = x.at;
  }
  const dueAt = since + p.everyDays * DAY_MS;

  if (last.effort === 'easy' && hitAll) {
    const w = top + p.step;
    return { weightLb: w, reps: target, change: 'up', reason: `${lastLine}, and it felt easy. Try ${w} lb today.`, plan: plan_ };
  }
  if (hitAll && (goal !== null || now.getTime() >= dueAt) && unsure(past)) {
    return {
      weightLb: top,
      reps: target,
      change: 'hold',
      reason: `${lastLine}, every rep. Stay at ${top} lb, and tell Val how hard it feels after your last set so the weight can go up.`,
      plan: plan_,
    };
  }
  if (hitAll && now.getTime() >= dueAt) {
    const w = top + p.step;
    return {
      weightLb: w,
      reps: target,
      change: 'up',
      reason: `${lastLine}, every rep. Time to add ${p.step}: try ${w} lb today.`,
      plan: plan_,
    };
  }
  if (!hitAll) {
    return {
      weightLb: top,
      reps: target,
      change: 'hold',
      reason: `${lastLine}. Stay at ${top} lb and get all ${target} reps on every set.`,
      plan: plan_,
    };
  }
  return {
    weightLb: top,
    reps: target,
    change: 'hold',
    reason: `${lastLine}. Stay at ${top} lb today; next jump to ${top + p.step} lb around ${fmtDate(dueAt)}.`,
    plan: plan_,
  };
}

/** Weight step for the + and − buttons: the person's own jump size, at least 2.5 lb. */
export function stepperStep(s: Suggestion, profile: CoachProfile | null, exercise: string): number {
  if (s.weightLb === null) return 5;
  return progressionFor(profile, exercise, s.weightLb).step;
}
