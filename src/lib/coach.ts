// Val's per-person load coaching: how much to lift today on each exercise,
// and how fast to add weight from here. Works from the person's own history
// (top weight, reps hit, how hard it felt) and a few facts about them (age,
// experience, goals, sore spots), so a 14 year old, a 45 year old and a
// 70 year old doing the same squat get different numbers and a different pace.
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
  change: 'start' | 'up' | 'hold' | 'down' | 'deload';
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
/** Days away from a lift before Val starts it lighter: about 10% off, and about 20% off after eight weeks. */
export const LAYOFF_DAYS = 14;
export const LONG_LAYOFF_DAYS = 56;

export function ageFrom(birthYear: number | null | undefined, now = new Date()): number | null {
  if (!birthYear || !Number.isFinite(birthYear)) return null;
  const age = now.getFullYear() - birthYear;
  return age >= 5 && age <= 110 ? age : null;
}

/** A typed birth year, or null if it isn't a sensible one. */
export function parseBirthYear(raw: string, now = new Date()): number | null {
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < MIN_BIRTH_YEAR || n > now.getFullYear() - 8) return null;
  return n;
}

type LiftKind = 'lower' | 'upper' | 'small';

const SMALL = /curl|raise|fly|flye|extension|kickback|pushdown|shrug|face pull|wrist|calf|reverse fly|pec deck|abduct|adduct/i;
const LOWER = /squat|deadlift|leg press|hip thrust|lunge|step-?up|split squat|hinge|good morning|glute|swing|hack|leg curl|rdl/i;
const AREA: Record<Limitation, RegExp> = {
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

/** Hit every rep at the working weight, and it wasn't a grind. */
function solid(p: Past): boolean {
  return p.effort !== 'hard' && p.reps.length > 0 && Math.min(...p.reps) >= p.target;
}
function rough(p: Past): boolean {
  return p.effort === 'hard' || (p.reps.length > 0 && Math.min(...p.reps) < p.target - 1);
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
 *   since the last jump (see progressionFor); otherwise hold.
 * - Felt hard or missed reps: hold, or drop a step if reps fell well short.
 * - Two rough workouts in a row: back off about 10% and build again.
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
  const weeksOnLift = (now.getTime() - past[past.length - 1].at) / (7 * DAY_MS);

  // Bodyweight: progress reps (or seconds) instead of load.
  if (last.top === null) {
    const p = progressionFor(profile, exercise, null, { timed, weeksOnLift, now });
    const best = Math.max(...last.reps, 0);
    const unit = timed ? 'sec' : 'reps';
    // When did they first reach today's rep count?
    let since = last.at;
    for (const x of past) {
      if (x.top !== null || Math.max(...x.reps, 0) < best) break;
      since = x.at;
    }
    const due = now.getTime() - since >= p.everyDays * DAY_MS;
    const base = Math.max(target, best);
    if (last.effort === 'easy' || (solid({ ...last, target: base }) && due)) {
      const next = base + p.step;
      return { weightLb: null, reps: next, change: 'up', reason: `Last time: ${best} ${unit}. Go for ${next} today.`, plan: paceText(p) };
    }
    return {
      weightLb: null,
      reps: base,
      change: 'hold',
      reason: `Last time: ${best} ${unit}. Match it with clean form today.`,
      plan: paceText(p),
    };
  }

  const top = last.top;
  const p = progressionFor(profile, exercise, top, { weeksOnLift, now });
  const lastLine = `Last time: ${last.reps.length} × ${Math.min(...last.reps)} at ${top} lb`;
  const plan_ = paceText(p);

  // Back after a break from this lift: start lighter and build back, whatever the last workout felt like.
  const awayDays = Math.floor((now.getTime() - last.at) / DAY_MS);
  if (awayDays >= LAYOFF_DAYS) {
    const w = Math.max(2.5, roundTo(top * (awayDays >= LONG_LAYOFF_DAYS ? 0.8 : 0.9), 2.5));
    const ago = awayDays >= 60 ? `${Math.round(awayDays / 30)} months` : `${Math.round(awayDays / 7)} weeks`;
    if (w < top) {
      return {
        weightLb: w,
        reps: target,
        change: 'deload',
        reason: `Last time: ${top} lb, about ${ago} ago. After a break, start at ${w} lb today and build back up.`,
        plan: plan_,
      };
    }
    // Too light to take a step off: the first day back holds, and never adds.
    return {
      weightLb: top,
      reps: target,
      change: 'hold',
      reason: `Last time: ${top} lb, about ${ago} ago. After a break, stay at ${top} lb today and build from there.`,
      plan: plan_,
    };
  }

  // Two rough sessions in a row at this weight: back off and rebuild.
  if (past.length >= 2 && rough(past[0]) && rough(past[1])) {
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
    const missedBadly = Math.min(...last.reps) < target - 1;
    if (missedBadly) {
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

  // When did they first lift this weight (in the current run at it)?
  let since = last.at;
  for (const x of past) {
    if (x.top === null || x.top < top) break;
    since = x.at;
  }
  const dueAt = since + p.everyDays * DAY_MS;
  const hitAll = Math.min(...last.reps) >= target;

  if (last.effort === 'easy' && hitAll) {
    const w = top + p.step;
    return { weightLb: w, reps: target, change: 'up', reason: `${lastLine}, and it felt easy. Try ${w} lb today.`, plan: plan_ };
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
