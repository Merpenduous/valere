// Where to start on an exercise someone hasn't done before: a lighter set (or,
// for people who lift regularly, a real one-rep max), then a share of that
// max, by experience and age. Children, and anyone whose age isn't known, never
// get a max worked out: they start light and go by how clean the reps are.
//
// Nothing here is saved, and nothing here asks about health.
//
// Where the numbers come from. The full list is in docs/starting-weights.md.
//  - New to lifting: 50 to 60% of a one-rep max or less at first (ACSM 2009),
//    40 to 60% (American Heart Association 2023).
//  - First months: 60 to 70% for 8 to 12 reps (ACSM 2009).
//  - 65 and up: beginners start lighter, for 10 to 15 reps, and not to failure
//    (NSCA 2019).
//  - Under 18: light weight, clean form, 6 to 15 reps, up 5 to 10% at a time,
//    and never a max test without a professional there (NSCA 2009). No maxes
//    before the body has finished growing (American Academy of Pediatrics).
import { AREA, ageFrom, type CoachProfile, type LiftKind, liftKind, progressionFor } from './coach';
import { guideFor } from './exercise-guides';
import { estimateOneRepMax, shareForReps } from './one-rep-max';
import { slotOf } from './plan';
import type { Limitation, PlanExercise, WorkoutSession } from './types';

// ---------- What is known about the person and the lift ----------

/** How much lifting someone has behind them. Six months of regular lifting is where the ACSM stops calling it novice. */
export type Lifting = 'new' | 'some' | 'steady';
export type Gear = 'barbell' | 'dumbbell' | 'kettlebell' | 'machine' | 'band' | 'body';

export const LIFTING: { id: Lifting; label: string }[] = [
  { id: 'new', label: 'New to it, or years ago' },
  { id: 'some', label: 'Less than 6 months' },
  { id: 'steady', label: '6 months or more' },
];

export const GEAR: { id: Gear; label: string }[] = [
  { id: 'barbell', label: 'Barbell' },
  { id: 'dumbbell', label: 'Dumbbells' },
  { id: 'kettlebell', label: 'Kettlebell' },
  { id: 'machine', label: 'Machine or cable' },
  { id: 'band', label: 'Band' },
  { id: 'body', label: 'Just my body' },
];

const DAY_MS = 24 * 60 * 60 * 1000;
/** Workouts with weights over at least six months that count as lifting regularly, about one and a half a week. */
const STEADY_WORKOUTS = 40;
const STEADY_DAYS = 182;

/**
 * How long someone has been lifting, as far as the app can tell. It is shown
 * already picked, so it can be put right. Null when nothing is known.
 */
export function liftingFrom(profile: CoachProfile | null, history: WorkoutSession[], now = new Date()): Lifting | null {
  const at = history
    .filter((s) => s.finishedAt !== null && s.sets.some((x) => (x.weightLb ?? 0) > 0))
    .map((s) => Date.parse(s.startedAt))
    .filter((t) => now.getTime() - t <= 365 * DAY_MS && t <= now.getTime());
  if (at.length >= STEADY_WORKOUTS && now.getTime() - Math.min(...at) >= STEADY_DAYS * DAY_MS) return 'steady';
  if (profile?.experience === 'returning') return 'some';
  if (at.length >= 8) return 'some';
  return profile?.experience ? 'new' : null;
}

/** What the exercise is done with, from its name and then its how-to guide. Null when neither says. */
export function gearFor(exercise: Pick<PlanExercise, 'name' | 'startWeightLb'>): Gear | null {
  if (exercise.startWeightLb === null) return 'body';
  const read = (text: string): Gear | null => {
    if (/\bbands?\b|banded/i.test(text)) return 'band';
    if (/kettlebell|\bkb\b/i.test(text) && !/dumbbell/i.test(text)) return 'kettlebell';
    if (/dumbbell|\bdb\b|goblet/i.test(text)) return 'dumbbell';
    if (/barbell|\bbb\b|smith/i.test(text)) return 'barbell';
    if (/machine|cable|pull-?down|push-?down|leg press|leg curl|leg extension|pec deck|hack squat/i.test(text)) return 'machine';
    return null;
  };
  const named = read(exercise.name);
  if (named) return named;
  const guide = guideFor(exercise.name);
  // A guide that lists a choice of gear doesn't say which one it is today.
  return guide.general || / or /i.test(guide.gear) ? null : (read(guide.title) ?? read(guide.gear));
}

const AREA_WORDS: Record<Limitation, string> = { knees: 'knees', back: 'back', shoulders: 'shoulders' };

export type StartPlan = {
  /**
   * `form`: start light and go by how the reps look and feel. `estimate`: work
   * a max out from a lighter set. `reps`: no weight, so find a number of reps.
   */
  path: 'form' | 'estimate' | 'reps';
  age: number | null;
  minor: boolean;
  lifting: Lifting;
  gear: Gear;
  kind: LiftKind;
  /** Of a one-rep max, to start at. Not used on the `form` path. */
  share: number;
  /** Reps to do in each set. */
  reps: number;
  /** Reps still in the tank at the end of a set. */
  reserve: number;
  sore: Limitation | null;
  /** A real one-rep max test is offered. */
  max: boolean;
  /** Why it isn't, in one line. Null when it is, or when there is nothing to say. */
  noMax: string | null;
};

/** From 65 the lighter shares apply: the age the NSCA's older adult statement goes by. */
export const OLDER = 65;

const SHARES: Record<Lifting, number> = { new: 0.5, some: 0.6, steady: 0.7 };
const LOWEST_SHARE = 0.4;

export function startPlan(exercise: PlanExercise, profile: CoachProfile | null, lifting: Lifting, gear: Gear, now = new Date()): StartPlan {
  const age = ageFrom(profile?.birthYear, now);
  // A birth year alone can be a year too old, so 18 only counts once the whole year has gone by.
  const adult = age !== null && age > 18;
  const minor = age !== null && !adult;
  const older = age !== null && age >= OLDER;
  const sore = (profile?.limitations ?? []).find((l) => AREA[l].test(exercise.name)) ?? null;
  const kind = liftKind(exercise.name);
  const share = Math.max(LOWEST_SHARE, SHARES[lifting] - (older ? 0.1 : 0) - (sore ? 0.1 : 0));
  const careful = !adult || older || lifting === 'new';
  // Sets of fewer than 8 are for later: the guidance for beginners, older adults and children is 8 to 15.
  const wanted = careful && exercise.reps < 8 ? 10 : exercise.reps;
  const reps = minor ? Math.min(wanted, 15) : wanted;
  const path = gear === 'body' ? 'reps' : !adult || gear === 'band' ? 'form' : 'estimate';

  let noMax: string | null = null;
  if (age === 18) noMax = 'Valere only knows your birth year, so max tests open up the year after you turn 18.';
  else if (minor) noMax = 'No max tests under 18. Clean reps with a light weight come first.';
  else if (path === 'reps' || gear === 'band') noMax = null;
  else if (!adult) noMax = 'Without an age, Valere keeps to a light start and doesn’t work out a max.';
  else if (lifting === 'new') noMax = 'A one-rep max test can wait until the move is second nature. This gets you there without one.';
  else if (lifting === 'some') noMax = 'A one-rep max test is for people with 6 months or more of regular lifting.';
  else if (sore) noMax = `No one-rep max test here, because you asked Val to go easy on your ${AREA_WORDS[sore]}.`;
  else if ((gear !== 'barbell' && gear !== 'machine') || kind === 'small') noMax = 'A one-rep max test suits big barbell and machine lifts. For this one, a lighter set is the safer way.';
  return {
    path,
    age,
    minor,
    lifting,
    gear,
    kind,
    share: Math.round(share * 100) / 100,
    reps,
    reserve: careful || lifting === 'some' ? 3 : 2,
    sore,
    max: path === 'estimate' && noMax === null,
    noMax,
  };
}

// ---------- Weights that exist ----------

/** An empty Olympic bar. */
export const BAR_LB = 45;
const SMALL_HANDS = [2, 3, 5, 8, 10, 12, 15];

/** The closest weight at or under `lb` that a gym is likely to have. Never less than the lightest. */
export function roundDown(lb: number, gear: Gear): number {
  const n = lb + 1e-6;
  if ((gear === 'dumbbell' || gear === 'kettlebell') && n < 20) return [...SMALL_HANDS].reverse().find((w) => w <= n) ?? SMALL_HANDS[0];
  return Math.max(5, Math.floor(n / 5) * 5);
}

/** The next weight up or down that a gym is likely to have. */
export function notch(lb: number, gear: Gear, dir: 1 | -1): number {
  if ((gear === 'dumbbell' || gear === 'kettlebell') && (dir > 0 ? lb < 15 : lb <= 15)) {
    const list = dir > 0 ? SMALL_HANDS : [...SMALL_HANDS].reverse();
    return list.find((w) => (dir > 0 ? w > lb : w < lb)) ?? SMALL_HANDS[0];
  }
  return Math.max(5, dir > 0 ? Math.floor(lb / 5) * 5 + 5 : Math.ceil(lb / 5) * 5 - 5);
}

const HANDS = /one[- ]arm|single[- ]arm|goblet|one dumbbell/i;

/** "each hand", for lifts that use a dumbbell in both. Dumbbell weights are always the number on one of them. */
export function perHand(exercise: string, gear: Gear): boolean {
  return gear === 'dumbbell' && !HANDS.test(exercise);
}

/**
 * A light first weight to try. From a lift they already do that trains the
 * same movement on the same kind of gear, else the plan's own weight, else a
 * light one for that gear. Only ever a place to begin the try-out from.
 */
export function firstTry(plan: StartPlan, exercise: PlanExercise, planWeightLb: number | null, history: WorkoutSession[]): { weightLb: number; from: string | null } {
  const light = plan.path === 'form' || plan.lifting === 'new' || (plan.age ?? 0) >= OLDER;
  const slot = slotOf(exercise.name);
  const best = new Map<string, number>();
  for (const s of slot ? history : []) {
    if (s.finishedAt === null) continue;
    for (const x of s.sets) {
      if (!x.weightLb || x.reps < 1 || x.exercise.trim().toLowerCase() === exercise.name.trim().toLowerCase()) continue;
      if (slotOf(x.exercise) !== slot || liftKind(x.exercise) !== plan.kind || gearFor({ name: x.exercise, startWeightLb: 0 }) !== plan.gear) continue;
      best.set(x.exercise, Math.max(best.get(x.exercise) ?? 0, x.weightLb * (1 / shareForReps(x.reps))));
    }
  }
  // The weakest of the similar lifts: a bench press says little about how a fly will go.
  const [name, max] = [...best.entries()].sort((a, b) => a[1] - b[1])[0] ?? [];
  if (name && max) return { weightLb: roundDown(max * (light ? 0.4 : 0.6), plan.gear), from: name };
  if (planWeightLb) return { weightLb: roundDown(planWeightLb, plan.gear), from: null };
  const hands = plan.gear === 'dumbbell' || plan.gear === 'kettlebell';
  // A light training bar for a child, an empty bar for anyone else.
  const lb = plan.gear === 'barbell' ? (plan.minor ? 15 : BAR_LB) : hands ? (plan.kind === 'lower' ? 10 : 5) : plan.kind === 'lower' ? 30 : plan.kind === 'upper' ? 20 : 10;
  return { weightLb: roundDown(light && plan.gear !== 'barbell' ? lb * 0.75 : lb, plan.gear), from: null };
}

// ---------- The answer ----------

export type Start = {
  /** Null when there is no weight to give: a band, or a bodyweight move. */
  weightLb: number | null;
  reps: number;
  /** One line on why. */
  reason: string;
  /** The max it was worked out from, when there was one. */
  maxLb: number | null;
  /** Something to know about the weight itself, e.g. that it is lighter than an empty bar. */
  note: string | null;
};

const WHO: Record<Lifting, string> = {
  new: 'the usual first step for someone new to lifting',
  some: 'the usual start in your first months',
  steady: 'in the usual range for starting a lift',
};

/** From a one-rep max, tested or estimated, to a weight to start at. Always rounded down. */
export function startFromMax(plan: StartPlan, maxLb: number, tested: boolean): Start {
  const forReps = shareForReps(plan.reps + plan.reserve);
  const share = Math.min(plan.share, forReps);
  const raw = maxLb * share;
  const weightLb = roundDown(raw, plan.gear);
  const lighter = [plan.age !== null && plan.age >= OLDER ? 'your age' : null, plan.sore ? `your ${AREA_WORDS[plan.sore]}` : null].filter(Boolean).join(' and ');
  const why = share < plan.share ? `light enough for ${plan.reps} clean reps` : WHO[plan.lifting] + (lighter ? `, a little lighter for ${lighter}` : '');
  return {
    weightLb,
    reps: plan.reps,
    maxLb,
    reason: `About ${Math.round(share * 100)}% of ${tested ? 'your' : 'an estimated'} ${Math.round(maxLb)} lb max: ${why}.`,
    note:
      plan.gear === 'barbell' && weightLb < BAR_LB
        ? `That’s less than an empty ${BAR_LB} lb bar. Use a lighter bar, or dumbbells, until you’re ready for it.`
        : weightLb > raw + 0.01
          ? 'That’s about the lightest there is. If it feels heavy, do the move with no weight first.'
          : null,
  };
}

/** How to go up from here. The rule is the ACSM's and the AHA's: 2 to 10% once there are 1 or 2 reps to spare two workouts in a row. */
export function movingUp(plan: StartPlan, profile: CoachProfile | null, exercise: string, start: Start): string {
  if (start.weightLb === null) return `When you can do 2 more reps than ${start.reps}, two workouts in a row, go for ${plan.gear === 'band' ? 'a stronger band' : 'more reps or a harder version'}.`;
  const step = progressionFor(profile, exercise, start.weightLb).step;
  return `When you can do 1 or 2 extra reps two workouts in a row, add about ${step} lb. Tell Val how your last set felt and it suggests when.`;
}

// ---------- The lighter set ----------

export type Tried = { weightLb: number; reps: number; /** Reps they had left. 5 means "5 or more". */ left: number };
/** Most sets a try-out takes. After that the best answer so far stands. */
export const MOST_TRIES = 4;
export const LEFT_MOST = 5;

export type Verdict = { again: { weightLb: number; why: string } } | { start: Start };

/**
 * The next weight up when a set was too light to go by. NSCA test steps are 10
 * to 20 lb for the upper body and 30 to 40 for the lower. New lifters and older
 * adults take smaller ones, and nobody goes up by more than half.
 */
function heavier(plan: StartPlan, lb: number): number {
  const small = plan.lifting !== 'steady' || (plan.age ?? 0) >= OLDER;
  const step = plan.kind === 'small' ? 5 : plan.kind === 'lower' ? (small ? 20 : 30) : small ? 10 : 20;
  const each = plan.gear === 'dumbbell' || plan.gear === 'kettlebell' ? step / 2 : step;
  return Math.max(notch(lb, plan.gear, 1), roundDown(Math.min(lb + each, lb * 1.5), plan.gear));
}

/** What a lighter set says: try again heavier or lighter, or start here. For the `estimate` path. */
export function judgeSet(plan: StartPlan, tries: Tried[]): Verdict {
  const last = tries[tries.length - 1];
  const spent = tries.length >= MOST_TRIES;
  if (last.reps < 3 && last.left < 2) {
    const down = Math.min(notch(last.weightLb, plan.gear, -1), roundDown(last.weightLb * (last.reps < 1 ? 0.5 : 0.8), plan.gear));
    if (!spent && down < last.weightLb) return { again: { weightLb: down, why: 'That was heavy. Rest, then go lighter so the reps stay clean.' } };
  }
  const max = last.left >= LEFT_MOST ? null : estimateOneRepMax(last.weightLb, last.reps, last.left);
  if (max !== null) {
    const start = startFromMax(plan, max, false);
    // They may have just shown that the empty bar is no trouble.
    const bar = start.note !== null && plan.gear === 'barbell' && tries.some((t) => t.weightLb >= BAR_LB && t.reps + t.left >= plan.reps + plan.reserve);
    return { start: bar ? { ...start, note: `An empty bar is ${BAR_LB} lb. Use a lighter bar if there is one. If not, the empty bar is fine: you did it with reps to spare.` } : start };
  }
  if (last.reps < 1) {
    // Nothing went up this time: the last one that did, or well under what didn't.
    const good = [...tries].reverse().find((t) => t.reps >= 3);
    if (good) return { start: easyStart(plan, forPlan(plan, good), 'The heaviest of your tries that went well.') };
    return { start: easyStart(plan, roundDown(last.weightLb * 0.5, plan.gear), 'That was too heavy for now, so begin well under it and put clean reps first.') };
  }
  if (!spent) return { again: { weightLb: heavier(plan, last.weightLb), why: 'Too light to go by. Rest, then try a bit more weight.' } };
  return { start: easyStart(plan, forPlan(plan, last), 'You’ve just done this one with reps to spare, so it’s a good place to begin.') };
}

/** The weight of a set, less when the plan asks for more reps than that set showed they have. */
function forPlan(plan: StartPlan, t: Tried): number {
  const share = shareForReps(plan.reps + plan.reserve) / shareForReps(t.reps + t.left);
  return plan.reps > t.reps + t.left ? roundDown(t.weightLb * share, plan.gear) : t.weightLb;
}

/** An answer that doesn't come from a max. */
const easyStart = (plan: StartPlan, weightLb: number, reason: string): Start => ({ weightLb, reps: plan.reps, maxLb: null, reason, note: null });

// ---------- By form and feel ----------

export type Feel = 'easy' | 'right' | 'hard';
export const FEELS: { id: Feel; label: string; desc: string }[] = [
  { id: 'easy', label: 'Easy', desc: '4 or more reps left, form stayed clean' },
  { id: 'right', label: 'Just right', desc: '2 or 3 left, form stayed clean' },
  { id: 'hard', label: 'Too much', desc: 'barely made it, or form slipped' },
];

/** For children, unknown ages and bands. No max is worked out, now or later: one small step at a time until the last reps take some work. */
export function judgeFeel(plan: StartPlan, tries: { weightLb: number | null; feel: Feel }[]): Verdict {
  const last = tries[tries.length - 1];
  const start = (weightLb: number | null, reason: string): Verdict => ({ start: { weightLb, reps: plan.reps, maxLb: null, reason, note: null } });
  if (last.weightLb === null) {
    if (last.feel === 'right') return start(null, `This band leaves you 2 or 3 clean reps to spare after ${plan.reps}.`);
    if (tries.length >= MOST_TRIES) return start(null, 'Stay with the lightest band that keeps your form clean.');
    return { again: { weightLb: 0, why: last.feel === 'easy' ? 'Try the next band up.' : 'Try a lighter band, or stand closer to where it’s tied.' } };
  }
  const now = last.weightLb;
  const clean = `You did ${plan.reps} clean reps with a few to spare, which is the place to begin.`;
  if (last.feel === 'right') return start(now, clean);
  if (last.feel === 'hard') {
    const easy = Math.max(0, ...tries.filter((t) => t.feel === 'easy' && (t.weightLb ?? 0) < now).map((t) => t.weightLb as number));
    if (easy) return start(easy, 'The heaviest one your form stayed clean on.');
    const down = Math.min(notch(now, plan.gear, -1), roundDown(now * 0.9, plan.gear));
    if (down >= now) return start(now, 'That’s the lightest there is. Do fewer reps, or the move with no weight, until it feels smooth.');
    if (tries.length >= MOST_TRIES) return start(down, 'A step lighter than your last try, so your form can stay clean.');
    return { again: { weightLb: down, why: 'Rest, then go a step lighter. Clean reps come first.' } };
  }
  if (tries.length >= MOST_TRIES) return start(now, clean);
  const up = Math.max(notch(now, plan.gear, 1), roundDown(now * 1.1, plan.gear));
  // It was already too much a moment ago.
  if (tries.some((t) => t.feel === 'hard' && (t.weightLb ?? 0) <= up)) return start(now, 'The heaviest one your form stayed clean on.');
  return { again: { weightLb: up, why: 'Rest, then go up one small step.' } };
}

// ---------- With no weight ----------

const EASIER: [RegExp, string][] = [
  [/push-?up/i, 'Put your hands higher: a wall, a counter or a bench.'],
  [/pull-?up|chin-?up/i, 'Use a band or an assisted machine, or lower yourself slowly from the top.'],
  [/squat|lunge|step-?up/i, 'Sit back to a chair, or hold on to something sturdy.'],
  [/dip/i, 'Keep your feet on the floor to take some of the weight.'],
];

/** Reps to start at, from one easy set. Nobody is asked to go until they can't. */
export function startFromReps(plan: StartPlan, exercise: string, reps: number, left: number): Start {
  const total = Math.max(0, reps) + left;
  const n = Math.max(1, Math.min(plan.reps, total - plan.reserve));
  const easier = total < 6 ? (EASIER.find(([re]) => re.test(exercise))?.[1] ?? 'Look for an easier version until you can do 8.') : null;
  return {
    weightLb: null,
    reps: n,
    maxLb: null,
    reason: n < plan.reps ? `${n} clean ${n === 1 ? 'rep' : 'reps'} a set leaves you about ${plan.reserve} to spare. Build up to ${plan.reps} from there.` : `You can do ${plan.reps} with reps to spare, so start there.`,
    note: easier ?? (n === plan.reps && total >= plan.reps * 2 ? 'If it’s too easy, lower yourself slowly, over 3 seconds.' : null),
  };
}

// ---------- A real one-rep max ----------

export type MaxStep = { weightLb: number; reps: string; restSec: number };

/** The warm-ups before the single lifts: half for 5 to 10, 70% for 3 to 5, 85% for 2 or 3. */
export function maxWarmUps(plan: StartPlan, guessLb: number): MaxStep[] {
  const at = (share: number) => Math.max(plan.gear === 'barbell' ? Math.min(BAR_LB, roundDown(guessLb, plan.gear)) : 0, roundDown(guessLb * share, plan.gear));
  return [
    { weightLb: at(0.5), reps: '5 to 10', restSec: 60 },
    { weightLb: at(0.7), reps: '3 to 5', restSec: 60 },
    { weightLb: at(0.85), reps: '2 or 3', restSec: 180 },
  ];
}

export type Single = { weightLb: number; made: boolean };
/** Fewer than five single lifts, so the last one isn't a test of how tired they are. */
export const MOST_SINGLES = 4;
export const SINGLE_REST_SEC = 180;

/** The first single, a little under what they think their max is. */
export const firstSingle = (plan: StartPlan, guessLb: number) => roundDown(guessLb * 0.95, plan.gear);

/** After each single: the next weight, or the max once it is known. Null for a max means none of them went up. */
export function judgeSingles(plan: StartPlan, singles: Single[]): { nextLb: number } | { maxLb: number | null } {
  const made = Math.max(0, ...singles.filter((s) => s.made).map((s) => s.weightLb));
  const last = singles[singles.length - 1];
  const missed = singles.filter((s) => !s.made).map((s) => s.weightLb);
  if (singles.length >= MOST_SINGLES) return { maxLb: made || null };
  const step = plan.kind === 'lower' ? 10 : 5;
  if (last.made) {
    const next = last.weightLb + step;
    return missed.some((w) => w <= next) ? { maxLb: made } : { nextLb: next };
  }
  const next = Math.max(5, last.weightLb - step);
  if (next <= made || next >= last.weightLb) return { maxLb: made || null };
  return { nextLb: next };
}
