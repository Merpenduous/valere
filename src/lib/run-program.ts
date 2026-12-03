// ============================================================================
// PLEASE REVIEW: every training number in this file (the run/walk ladder, how
// fast running time grows, long-run caps, cutback and taper sizes, tempo and
// interval sessions, and how missed or hard weeks are handled) is a
// conservative software default. They have not yet been checked by someone
// with coaching knowledge and should be before runners rely on them. Nothing
// here is medical advice.
// ============================================================================
//
// Val's running program: what to run this week, how the program moves on from
// one week to the next, and which days the runs go on next to the lifts.
// Pure functions only: no React, no storage, and the caller passes the date.
//
// The principles the numbers encode:
//  - Nearly all running is at an easy, conversational effort.
//  - Time grows before intensity, and only one of the two changes in a week.
//  - A week's running time rises at most about 10%, and the long run at most
//    10 minutes. Every fourth week is a lighter cutback week at about 80%,
//    and the week after it only comes back to where the plan was.
//  - Hard days (long, tempo, intervals, race) are never back to back, across
//    the week boundary too, and a week has at most one tempo or interval
//    session. There are none at all until the runner can run 30 minutes
//    without stopping.
//  - Near a race the calendar decides: no long run within 3 days of race day
//    and no tempo or interval run within 4, the last long run is shortened,
//    and the week after the race is short and easy.
//  - Race day is never one long run far beyond what the plan has built to.
//    When it would be, it is run/walk and the screen says the plan cannot
//    safely get the runner ready by then.
//  - Every run starts and ends with a 5 minute walk.
//  - People under 16 or 55 and up, and people with sore knees, spend two
//    weeks on each step instead of one. That pace is fixed when the program
//    starts. Under 16 there are no tempo or interval sessions; at 55 and up,
//    or with sore knees, tempo only.
//  - Time off is counted from the last week actually run. Two or three weeks
//    off: back two weeks, easy running only. Four or more: back to at most
//    about 60% of that week, on run/walk if need be.
import { ageFrom, liftKind } from './coach';
import { mondayOf } from './plan';
import type { Effort, Limitation, OnboardingAnswers, PlanRun, RunAbility, RunBlock, RunGoal, RunKind, RunnerProfile, RunStepKind } from './types';

// ---------- The run/walk ladder ----------

/** One rung of the run/walk ladder: run, walk, repeat. `walkMin` 0 is one continuous run. */
export type RunWalkStage = { runMin: number; walkMin: number; reps: number };

/** Twelve rungs from 1 minute of running at a time to 30 minutes without stopping. Three sessions a week. */
export const RUN_WALK_STAGES: RunWalkStage[] = [
  { runMin: 1, walkMin: 2, reps: 8 },
  { runMin: 2, walkMin: 2, reps: 6 },
  { runMin: 3, walkMin: 2, reps: 5 },
  { runMin: 4, walkMin: 2, reps: 4 },
  { runMin: 5, walkMin: 2, reps: 4 },
  { runMin: 7, walkMin: 2, reps: 3 },
  { runMin: 9, walkMin: 2, reps: 3 },
  { runMin: 12, walkMin: 2, reps: 2 },
  { runMin: 15, walkMin: 1, reps: 2 },
  { runMin: 20, walkMin: 0, reps: 1 },
  { runMin: 25, walkMin: 0, reps: 1 },
  { runMin: 30, walkMin: 0, reps: 1 },
];

/** Sessions a week on the ladder, whatever the runner picked for later. */
const LADDER_RUNS = 3;

/** The rung someone starts on (1 = first). A little below what they said they can do, on purpose. */
const ENTRY_STAGE: Record<RunAbility, number> = { none: 1, run_5min: 4, run_15min: 8, run_30min: 11, run_60min: 12 };

export function entryStage(ability: RunAbility): number {
  return ENTRY_STAGE[ability] ?? 1;
}

const CAN_RUN_30: RunAbility[] = ['run_30min', 'run_60min'];

/** Whether the runner can already run 30 minutes without stopping. */
export function canRun30(ability: RunAbility): boolean {
  return CAN_RUN_30.includes(ability);
}

/**
 * Whether a goal should be offered to someone with this ability. A half
 * marathon needs 30 minutes of continuous running first. (A profile that has
 * it anyway is still safe: the program starts on the run/walk ladder.)
 */
export function goalAvailable(goal: RunGoal, ability: RunAbility): boolean {
  return goal !== 'half' || canRun30(ability);
}

// ---------- Goal plans ----------

type RaceGoal = Exclude<RunGoal, 'first_5k'>;

type GoalSpec = {
  /** Weeks in the plan after any run/walk weeks, taper included. */
  weeks: number;
  taperWeeks: number;
  /** Share of normal running time in each taper week, first to last. The last is race week. */
  taper: number[];
  longCapMin: number;
  easyCapMin: number;
  /** Weeks of easy running only before the first tempo session. */
  baseWeeks: number;
  /** How much of each week's extra time goes to the long run. */
  longShare: number;
  /** Tempo and interval sessions in the order they are introduced. */
  quality: Quality[];
  raceMi: number;
  /** A rough guess at race time for a beginner, only so race day has a length in the plan. */
  raceMin: number;
};

type Quality = { tempoMin: number } | { reps: number; hardMin: number };

const T = (tempoMin: number): Quality => ({ tempoMin });
const I = (reps: number, hardMin: number): Quality => ({ reps, hardMin });

const GOALS: Record<RaceGoal, GoalSpec> = {
  '5k': {
    weeks: 8,
    taperWeeks: 1,
    taper: [0.7],
    longCapMin: 45,
    easyCapMin: 35,
    baseWeeks: 4,
    longShare: 0.6,
    quality: [T(10), I(4, 2), T(15), I(5, 2), T(20), I(6, 2), I(4, 3)],
    raceMi: 3.1,
    raceMin: 35,
  },
  '10k': {
    weeks: 10,
    taperWeeks: 1,
    taper: [0.7],
    longCapMin: 75,
    easyCapMin: 45,
    baseWeeks: 4,
    longShare: 0.7,
    quality: [T(10), I(4, 2), T(15), I(5, 2), T(20), I(6, 2), I(4, 3), I(5, 3), I(6, 3)],
    raceMi: 6.2,
    raceMin: 70,
  },
  half: {
    weeks: 12,
    taperWeeks: 2,
    taper: [0.75, 0.5],
    longCapMin: 120,
    easyCapMin: 50,
    // The long run matters most for a half, so easy time builds for longer and the only quality is tempo.
    baseWeeks: 8,
    longShare: 0.8,
    quality: [T(10), T(15), T(20)],
    raceMi: 13.1,
    raceMin: 150,
  },
};

/** Race distance in miles for the goal. */
export function raceMiles(goal: RunGoal): number {
  return goal === 'first_5k' ? 3.1 : GOALS[goal].raceMi;
}

/** Share of the week kept in a cutback week, and in a week repeated lighter. The two never multiply: the lower one is used. */
const CUTBACK = 0.8;
const LIGHTER = 0.9;
/**
 * A lighter run/walk week drops one repeat when that takes off no more than
 * this share of the session; otherwise each run is shortened to
 * LADDER_LIGHTER of its length.
 */
const LADDER_DROP_REP_MAX = 0.25;
const LADDER_LIGHTER = 0.85;
/** Most a week's running time may grow, and most minutes the long run may grow. */
const MAX_WEEKLY_RISE = 1.1;
const MAX_LONG_RISE_MIN = 10;
const WALK_SEC = 5 * 60;
const MIN_EASY_MIN = 10;
/** Days a tempo or interval session must sit before race day, and days the last long run must. */
const QUALITY_TO_RACE_DAYS = 5;
const LONG_TO_RACE_DAYS = 4;
/** A long run this close to race day (in days) is shortened by the taper. */
const LAST_LONG_WINDOW_DAYS = 10;
/** Hard repeats must first appear at least this many weeks before the taper starts, or the plan stays tempo and easy. */
const INTERVALS_BEFORE_TAPER_WEEKS = 2;
/** The week after race day: each run is this share of a normal easy run, and nothing is hard. */
const RECOVERY = 0.6;
/** After 4 or more weeks off, the first week back has at most this share of the running in the last week run. */
const RESTART_SHARE = 0.6;
/**
 * Race day is one run without stopping only when it is at most this many
 * times the longest run the plan has built to. Otherwise it is run/walk, no
 * longer than this many times the longest session so far.
 */
const RACE_MAX_OF_LONGEST = 2;
const RACE_MAX_OF_SESSION = 2;
/** Run/walk on race day for someone past the ladder: run this long at most, then walk a minute. */
const RACE_RUN_CHUNK_MIN = 10;
/** No profile is ever further into a program than this many weeks (four years). */
export const MAX_RUN_STEP = 208;

// ---------- Who gets which sessions ----------
//
// PLEASE REVIEW (coach): the three constants below decide who is given tempo
// and interval sessions. They are a cautious default chosen by software, not
// by a coach, and should be confirmed or changed by one.

/** Runners younger than this get easy and long runs only: no tempo, no intervals. */
const NO_QUALITY_UNDER_AGE = 16;
/** Runners this age or older get tempo runs but no hard-repeat intervals. */
const NO_INTERVALS_FROM_AGE = 55;
/** Runners with any of these limitations get tempo runs but no hard-repeat intervals. */
const NO_INTERVALS_WITH: Limitation[] = ['knees'];

// ---------- Small helpers ----------

/** What is needed to decide whether someone takes the slower pace. */
export type RunModifiers = Pick<OnboardingAnswers, 'birthYear' | 'limitations'>;

const limitationsOf = (mods: Partial<RunModifiers> | null | undefined): Limitation[] => (Array.isArray(mods?.limitations) ? mods.limitations : []);

/** Two weeks on each step instead of one: under 16, 55 and up, or sore knees. */
export function isSlowPaced(mods: Partial<RunModifiers> | null | undefined, now: Date): boolean {
  const age = ageFrom(mods?.birthYear, now);
  if (age !== null && (age < 16 || age >= 55)) return true;
  return limitationsOf(mods).includes('knees');
}

/** Which harder sessions a runner may be given: all of them, tempo only, or none. */
export type RunQuality = NonNullable<RunnerProfile['quality']>;

/** Under 16: easy and long runs only. 55 and up, or sore knees: tempo but no hard repeats. See the constants above. */
export function runQualityFor(mods: Partial<RunModifiers> | null | undefined, now: Date): RunQuality {
  const age = ageFrom(mods?.birthYear, now);
  if (age !== null && age < NO_QUALITY_UNDER_AGE) return 'none';
  if (age !== null && age >= NO_INTERVALS_FROM_AGE) return 'tempo';
  return limitationsOf(mods).some((l) => NO_INTERVALS_WITH.includes(l)) ? 'tempo' : 'all';
}

/**
 * The pace and sessions for a program starting in the week of `startedOn`.
 * These are written onto the running profile when the program starts or
 * restarts and are not worked out again after that: `profile.step` counts
 * weeks at that pace, so a birthday or a changed limitation part-way through
 * must not move the runner up or down the program.
 */
export function runnerPace(mods: Partial<RunModifiers> | null | undefined, startedOn: Date): { slow: boolean; quality: RunQuality } {
  return { slow: isSlowPaced(mods, startedOn), quality: runQualityFor(mods, startedOn) };
}

type Paced = Partial<Pick<RunnerProfile, 'slow' | 'quality' | 'startedOn'>>;

/**
 * The pace stored on the profile. A profile saved before it was stored is
 * read as of the week its program started (never as of today), so it gives
 * the same answer every time.
 */
function slowOf(profile: Paced, mods: Partial<RunModifiers> | null | undefined, fallback?: Date): boolean {
  if (typeof profile.slow === 'boolean') return profile.slow;
  const at = parseDay(profile.startedOn) ?? fallback;
  return at ? isSlowPaced(mods, at) : limitationsOf(mods).includes('knees');
}

function qualityOf(profile: Paced, mods: Partial<RunModifiers> | null | undefined, fallback?: Date): RunQuality {
  if (profile.quality === 'all' || profile.quality === 'tempo' || profile.quality === 'none') return profile.quality;
  const at = parseDay(profile.startedOn) ?? fallback;
  return at ? runQualityFor(mods, at) : limitationsOf(mods).some((l) => NO_INTERVALS_WITH.includes(l)) ? 'tempo' : 'all';
}

/** Long runs, tempo, intervals and race day. These never go on back-to-back days. */
export function isHardRun(kind: RunKind): boolean {
  return kind === 'long' || kind === 'tempo' || kind === 'intervals' || kind === 'race';
}

/** Tempo and interval sessions. At most one a week. */
export function isQualityRun(kind: RunKind): boolean {
  return kind === 'tempo' || kind === 'intervals';
}

function secondsOf(run: Pick<PlanRun, 'blocks'>, kinds?: RunStepKind[]): number {
  let sec = 0;
  for (const b of run.blocks) {
    for (const s of b.steps) if (!kinds || kinds.includes(s.kind)) sec += b.reps * s.seconds;
  }
  return sec;
}

/** Whole length of a planned run in minutes, walks at each end included. */
export function plannedMinutes(run: Pick<PlanRun, 'blocks'>): number {
  return Math.round(secondsOf(run) / 60);
}

/** Minutes spent running (easy, tempo, hard, and the jog between hard repeats). Walks don't count. */
export function runningMinutes(run: Pick<PlanRun, 'blocks'>): number {
  return Math.round(secondsOf(run, ['run', 'tempo', 'hard', 'recover']) / 60);
}

/** Running minutes across a week of runs. */
export function weekRunningMinutes(runs: Pick<PlanRun, 'blocks'>[]): number {
  return runs.reduce((sum, r) => sum + runningMinutes(r), 0);
}

function minutesText(sec: number): string {
  const m = sec / 60;
  return `${Number.isInteger(m) ? m : m.toFixed(1)} min`;
}

function raceName(mi: number | null | undefined): string {
  if (mi == null) return '';
  if (Math.abs(mi - 3.1) < 0.05) return '5K';
  if (Math.abs(mi - 6.2) < 0.05) return '10K';
  if (Math.abs(mi - 13.1) < 0.05) return 'Half marathon';
  return `${mi} mi`;
}

/** "Run 2 min, walk 2 min × 6", "Easy run 30 min", "Tempo run 30 min, 15 min steady"... */
export function runLabel(run: Pick<PlanRun, 'kind' | 'blocks' | 'distanceMi'>): string {
  const main = run.blocks.find((b) => b.steps.length > 1);
  const running = `${runningMinutes(run)} min`;
  switch (run.kind) {
    case 'run_walk': {
      const r = main?.steps.find((s) => s.kind === 'run');
      const w = main?.steps.find((s) => s.kind === 'walk');
      if (!main || !r || !w) return `Run ${running}`;
      return `Run ${minutesText(r.seconds)}, walk ${minutesText(w.seconds)} × ${main.reps}`;
    }
    case 'easy':
      return `Easy run ${running}`;
    case 'long':
      return `Long run ${running}`;
    case 'tempo':
      return `Tempo run ${running}, ${Math.round(secondsOf(run, ['tempo']) / 60)} min steady`;
    case 'intervals': {
      const h = main?.steps.find((s) => s.kind === 'hard');
      const e = main?.steps.find((s) => s.kind === 'recover');
      if (!main || !h || !e) return `Intervals ${running}`;
      return `Intervals ${running}: ${main.reps} × ${minutesText(h.seconds)} hard, ${minutesText(e.seconds)} easy`;
    }
    case 'race': {
      const name = raceName(run.distanceMi);
      return name ? `Race day: ${name}` : 'Race day';
    }
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A YYYY-MM-DD date at local midnight, or null when it isn't one. */
function parseDay(iso: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
}

/** Whole weeks from one Monday to another (negative when `to` is earlier). */
function weeksBetween(fromMonday: string, toMonday: string): number {
  const a = parseDay(fromMonday);
  const b = parseDay(toMonday);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / (7 * DAY_MS));
}

/** Race day as a weekday, 0 = Monday ... 6 = Sunday, or null with no race date. */
export function raceDayOf(profile: Pick<RunnerProfile, 'raceDate'>): number | null {
  const d = parseDay(profile.raceDate);
  return d ? (d.getDay() + 6) % 7 : null;
}

// ---------- Building one run ----------

type Draft = Omit<PlanRun, 'week' | 'of'>;

const one = (kind: RunStepKind, minutes: number): RunBlock => ({ reps: 1, steps: [{ kind, seconds: Math.round(minutes * 60) }] });

/** A run with the 5 minute walk at each end. */
function draft(kind: RunKind, middle: RunBlock[], distanceMi: number | null = null): Draft {
  return {
    kind,
    blocks: [{ reps: 1, steps: [{ kind: 'warmup', seconds: WALK_SEC }] }, ...middle, { reps: 1, steps: [{ kind: 'cooldown', seconds: WALK_SEC }] }],
    distanceMi,
  };
}

const steady = (kind: 'easy' | 'long', minutes: number): Draft => draft(kind, [one('run', Math.max(1, minutes))]);

const runWalk = (kind: RunKind, reps: number, runSec: number, walkSec: number, distanceMi: number | null = null): Draft =>
  draft(
    kind,
    [
      {
        reps,
        steps: [
          { kind: 'run', seconds: runSec },
          { kind: 'walk', seconds: walkSec },
        ],
      },
    ],
    distanceMi,
  );

/**
 * One session on a rung. A lighter week takes roughly 10 to 25% off: one
 * repeat fewer where that is a small enough share, otherwise the same number
 * of shorter runs. It never halves the session.
 */
function stageRun(stage: RunWalkStage, lighter: boolean): Draft {
  if (stage.walkMin <= 0) return steady('easy', lighter ? Math.floor(stage.runMin * LIGHTER) : stage.runMin);
  let reps = stage.reps;
  let runSec = stage.runMin * 60;
  if (lighter) {
    if (reps > 1 && 1 / reps <= LADDER_DROP_REP_MAX) reps -= 1;
    else runSec = Math.max(30, Math.round((runSec * LADDER_LIGHTER) / 30) * 30);
  }
  return runWalk('run_walk', reps, runSec, stage.walkMin * 60);
}

const isTempo = (q: Quality): q is { tempoMin: number } => 'tempoMin' in q;

/** Minutes a tempo or interval session needs between the walks: the work plus 5 easy minutes each side. */
function qualityNeed(q: Quality): number {
  return (isTempo(q) ? q.tempoMin : q.reps * q.hardMin * 2) + 10;
}

/** The session is as long as an easy run that week, or as long as the work needs if that is more. */
function qualityRun(q: Quality, easyMin: number): Draft {
  const total = Math.max(easyMin, qualityNeed(q));
  const work = qualityNeed(q) - 10;
  const before = one('run', total - work - 5);
  const after = one('run', 5);
  if (isTempo(q)) return draft('tempo', [before, one('tempo', q.tempoMin), after]);
  const repeat: RunBlock = {
    reps: q.reps,
    steps: [
      { kind: 'hard', seconds: q.hardMin * 60 },
      { kind: 'recover', seconds: q.hardMin * 60 },
    ],
  };
  return draft('intervals', [before, repeat, after]);
}

/** What the runner has built to: the longest run without stopping, and the longest session, in minutes. */
type Built = { contMin: number; runMin: number; walkMin: number; sessionMin: number };

function raceMinutes(goal: RunGoal): number {
  return goal === 'first_5k' ? 40 : GOALS[goal].raceMin;
}

/**
 * Race day. One run without stopping when the plan has built far enough for
 * that. Otherwise run/walk at the ratio the runner trains at, and no longer
 * than the progression supports, so the plan never asks for a continuous run
 * far beyond anything it has built to. `raceUnready` on the week says so.
 */
function raceRun(goal: RunGoal, built: Built): Draft {
  const minutes = raceMinutes(goal);
  const mi = raceMiles(goal);
  if (minutes <= built.contMin * RACE_MAX_OF_LONGEST) return draft('race', [one('run', minutes)], mi);
  const run = built.walkMin > 0 ? built.runMin : Math.max(1, Math.min(built.contMin, RACE_RUN_CHUNK_MIN));
  const walk = built.walkMin > 0 ? built.walkMin : 1;
  const total = Math.min(minutes, Math.max(run + walk, built.sessionMin * RACE_MAX_OF_SESSION));
  const reps = Math.max(1, Math.min(30, Math.floor(total / (run + walk))));
  return runWalk('race', reps, Math.round(run * 60), Math.round(walk * 60), mi);
}

// ---------- The program ----------

type Program = {
  /** First ladder rung (0-based) and weeks spent on each rung. */
  entry: number;
  pace: number;
  /** Weeks on the run/walk ladder before the goal plan. 0 when there is none. */
  ladderWeeks: number;
  /** Building weeks of the goal plan, before the taper. 0 for first_5k. */
  buildWeeks: number;
  /** Weeks in the goal plan after the ladder, taper included. 0 for first_5k. */
  planWeeks: number;
  taperWeeks: number;
  /** Whole program in weeks when there is no race date. */
  total: number;
  spec: GoalSpec | null;
  /** The tempo and interval sessions this runner may be given, in order. */
  quality: Quality[];
};

type ProgramProfile = Pick<RunnerProfile, 'goal' | 'ability'> & Partial<Pick<RunnerProfile, 'entryRung' | 'slow' | 'quality' | 'startedOn'>>;

function programOf(profile: ProgramProfile, slow: boolean, mode: RunQuality = 'all'): Program {
  const pace = slow ? 2 : 1;
  const rungs = RUN_WALK_STAGES.length;
  // A long break can put any runner back on the ladder at a rung of its own (see `advanceRunner`).
  const restarted = typeof profile.entryRung === 'number' && Number.isInteger(profile.entryRung);
  const onLadder = profile.goal === 'first_5k' || !canRun30(profile.ability) || restarted;
  const from = restarted ? (profile.entryRung as number) + 1 : entryStage(profile.ability);
  const entry = Math.min(rungs, Math.max(1, from)) - 1;
  const ladderWeeks = onLadder ? (rungs - entry) * pace : 0;
  if (profile.goal === 'first_5k') return { entry, pace, ladderWeeks, buildWeeks: 0, planWeeks: 0, taperWeeks: 0, total: ladderWeeks, spec: null, quality: [] };
  const spec = GOALS[profile.goal];
  // At the slower pace every building week is done twice; the taper is not.
  const buildWeeks = (spec.weeks - spec.taperWeeks) * pace;
  const planWeeks = buildWeeks + spec.taperWeeks;
  const quality = mode === 'none' ? [] : mode === 'tempo' ? spec.quality.filter(isTempo) : spec.quality;
  return { entry, pace, ladderWeeks, buildWeeks, planWeeks, taperWeeks: spec.taperWeeks, total: ladderWeeks + planWeeks, spec, quality };
}

/** The program for a profile, at the pace and with the sessions fixed when it started. */
function programFor(profile: ProgramProfile, mods: Partial<RunModifiers> | null | undefined, fallback?: Date): Program {
  return programOf(profile, slowOf(profile, mods, fallback), qualityOf(profile, mods, fallback));
}

/** How many weeks the whole program takes for this runner when no race date squeezes it. */
export function programWeeks(profile: ProgramProfile, mods: Partial<RunModifiers> | null, now: Date): number {
  return programFor(profile, mods, now).total;
}

/** Minutes of the easy runs and the long run, and how many quality sessions have been introduced. */
type Level = { easy: number; long: number; q: number };

const isCutback = (week: number) => week % 4 === 3;
/** Whether a plan week adds anything. A cutback week does not, and neither does the week after it: that week only comes back to where the plan was. */
const buildsIn = (week: number) => !isCutback(week) && !isCutback(week - 1);

function startLevel(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, spec: GoalSpec, viaLadder: boolean): Level {
  const four = profile.runsPerWeek === 4;
  const strong = !viaLadder && profile.ability === 'run_60min';
  const easy = strong ? (four ? 30 : 35) : four ? 20 : 25;
  return { easy: Math.min(easy, spec.easyCapMin), long: Math.min(strong ? 45 : 30, spec.longCapMin), q: 0 };
}

/** Running minutes in a normal (not cutback) week at this level. */
function levelMinutes(lv: Level, prog: Program, runs: number): number {
  const quality = lv.q > 0 ? Math.max(lv.easy, qualityNeed(prog.quality[lv.q - 1])) : lv.easy;
  return lv.easy * (runs - 2) + quality + lv.long;
}

/**
 * The plan week (0-based) each of the first `count` quality sessions is
 * introduced in. This follows the calendar of the plan only, never the
 * minutes, and is the same walk `levelAt` does.
 */
function qualityIntroWeeks(prog: Program, count: number): number[] {
  const spec = prog.spec as GoalSpec;
  const out: number[] = [];
  let building = 0;
  let lastWasQuality = false;
  for (let w = 1; w <= MAX_RUN_STEP && out.length < count; w++) {
    if (!buildsIn(w)) continue;
    building++;
    if (building % prog.pace !== 0) continue;
    if (w >= spec.baseWeeks * prog.pace && out.length < prog.quality.length && !lastWasQuality) {
      out.push(w);
      lastWasQuality = true;
    } else lastWasQuality = false;
  }
  return out;
}

/**
 * The level reached in week `week` of the goal plan (0-based), walking forward
 * from the start. Each building week changes one thing: either the next
 * quality session is introduced, or time is added within the 10% limit. The
 * 10% is measured from the last full week the plan prescribed, and the week
 * after a cutback adds nothing.
 */
function levelAt(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, week: number): Level {
  const spec = prog.spec as GoalSpec;
  const runs = profile.runsPerWeek;
  const lv = startLevel(profile, spec, prog.ladderWeeks > 0);
  let peak = levelMinutes(lv, prog, runs);
  let building = 0;
  let lastWasQuality = false;
  for (let w = 1; w <= week; w++) {
    if (!buildsIn(w)) continue;
    building++;
    if (building % prog.pace !== 0) continue;
    if (w >= spec.baseWeeks * prog.pace && lv.q < prog.quality.length && !lastWasQuality) {
      lv.q++;
      lastWasQuality = true;
    } else {
      lastWasQuality = false;
      let room = Math.floor(peak * MAX_WEEKLY_RISE) - levelMinutes(lv, prog, runs);
      const longUp = Math.max(0, Math.min(MAX_LONG_RISE_MIN, spec.longCapMin - lv.long, Math.ceil(room * spec.longShare), room));
      lv.long += longUp;
      room -= longUp;
      const easyUp = Math.max(0, Math.min(Math.floor(room / (runs - 1)), spec.easyCapMin - lv.easy, 5));
      lv.easy += easyUp;
      // Raising the easy runs may not lengthen the quality session, so count what was really used.
      room = Math.floor(peak * MAX_WEEKLY_RISE) - levelMinutes(lv, prog, runs);
      lv.long += Math.max(0, Math.min(MAX_LONG_RISE_MIN - longUp, spec.longCapMin - lv.long, room));
    }
    peak = Math.max(peak, levelMinutes(lv, prog, runs));
  }
  return lv;
}

/** Runs in the order: easy, quality or easy, long, and a fourth easy run for four-day runners. */
function levelRuns(lv: Level, runs: number, scale: number, quality: Quality | null): Draft[] {
  const easy = Math.max(MIN_EASY_MIN, Math.round(lv.easy * scale));
  const out: Draft[] = [steady('easy', easy), quality ? qualityRun(quality, easy) : steady('easy', easy), steady('long', Math.max(easy, Math.round(lv.long * scale)))];
  if (runs === 4) out.push(steady('easy', easy));
  return out;
}

/** The week after race day: the same number of runs, all easy and short. */
function recoveryRuns(lv: Level, runs: number): Draft[] {
  const easy = Math.max(MIN_EASY_MIN, Math.round(lv.easy * RECOVERY));
  return Array.from({ length: runs }, () => steady('easy', easy));
}

type TrainingWeek = { runs: Draft[]; phase: 'run_walk' | 'base' | 'build'; cutback: boolean };

/** The plain training week for a step, before any taper or race day is laid over it. */
function trainingWeek(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, step: number, lighter: boolean, noQuality = false): TrainingWeek {
  if (step < prog.ladderWeeks || !prog.spec) {
    const run = () => stageRun(RUN_WALK_STAGES[rungAt(prog, step)], lighter);
    return { runs: Array.from({ length: LADDER_RUNS }, run), phase: 'run_walk', cutback: false };
  }
  const week = step - prog.ladderWeeks;
  const lv = levelAt(profile, prog, week);
  const cutback = isCutback(week);
  // Cutback, lighter and first-week-back weeks are easy running only.
  const quality = lv.q > 0 && !cutback && !lighter && !noQuality ? prog.quality[lv.q - 1] : null;
  // A lighter week on a cutback week is not cut twice: the lower of the two is used.
  const scale = Math.min(cutback ? CUTBACK : 1, lighter ? LIGHTER : 1);
  return { runs: levelRuns(lv, profile.runsPerWeek, scale, quality), phase: lv.q > 0 ? 'build' : 'base', cutback };
}

function rungAt(prog: Program, step: number): number {
  return Math.min(RUN_WALK_STAGES.length - 1, prog.entry + Math.floor(Math.max(0, step) / prog.pace));
}

/** What the runner has built to by a step of the program. */
function builtAt(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, step: number): Built {
  if (step < prog.ladderWeeks || !prog.spec) {
    const rung = RUN_WALK_STAGES[rungAt(prog, step)];
    return { contMin: rung.runMin, runMin: rung.runMin, walkMin: rung.walkMin, sessionMin: rung.reps * (rung.runMin + rung.walkMin) };
  }
  const long = levelAt(profile, prog, step - prog.ladderWeeks).long;
  return { contMin: long, runMin: long, walkMin: 0, sessionMin: long };
}

/**
 * What the runner has built to going into the taper, with `step` the last
 * building week. When the taper is race week alone, that last building week's
 * long run is itself shortened, so the full long run the week before it is
 * the longest run really done.
 */
function builtBeforeTaper(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, step: number): Built {
  const back = prog.taperWeeks === 1 ? 1 : 0;
  return builtAt(profile, prog, Math.max(prog.ladderWeeks, step - back));
}

export type RunPhase = 'run_walk' | 'base' | 'build' | 'peak' | 'taper' | 'maintain';

/** Where this week's runs may go, beyond the usual rules, because race day is near. Pass to `placeRuns`. */
export type PlaceLimits = {
  /** The last weekday (0 = Monday) the long run may go on so it is at least 4 days before race day, or null for any day. */
  latestLong: number | null;
  /** Days to leave without a run where there is a choice: the day before a race on the first day of next week. */
  keepFree: number[];
};

const NO_LIMITS: PlaceLimits = { latestLong: null, keepFree: [] };

/** Limits for the week before race week, when race day is on weekday `raceDow` of the next week. */
function limitsBefore(raceDow: number): PlaceLimits {
  const latest = raceDow + 7 - LONG_TO_RACE_DAYS;
  return { latestLong: latest >= 6 ? null : latest, keepFree: raceDow === 0 ? [6] : [] };
}

export type RunWeek = {
  runs: PlanRun[];
  phase: RunPhase;
  /** Week number in the program and how many weeks it has, as shown to the runner. */
  week: number;
  of: number;
  /** A lighter week at about 80%. */
  cutback: boolean;
  /** This week is the step repeated about 10% lighter. */
  lighter: boolean;
  /** Race day is this week. */
  raceWeek: boolean;
  /** Weeks until race week (0 = this week), or null when the program is over. */
  weeksToRace: number | null;
  /**
   * Race day comes before the full program fits. The plan only builds as far
   * as is safe by then and does not speed up to catch the date; the screen
   * should say so plainly.
   */
  tooClose: boolean;
  /** How many weeks short of the full program the race date is. 0 when it fits. */
  weeksShort: number;
  /**
   * The plan cannot safely get this runner ready for the race distance by
   * race day: the race is far longer than anything the plan will have built
   * to. Race day is then planned as run/walk and kept short. The screen should
   * say so plainly and suggest a later date or a shorter goal.
   */
  raceUnready: boolean;
  /** Extra limits on where this week's runs go. */
  limits: PlaceLimits;
};

function isStep(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function stepOf(profile: Pick<RunnerProfile, 'step'>): number {
  return Number.isFinite(profile.step) ? Math.min(MAX_RUN_STEP, Math.max(0, Math.floor(profile.step))) : 0;
}

function weekdayOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 6 ? v : fallback;
}

/**
 * The last step the runner will have finished before a race `toRace` weeks
 * away, moving on once a week. On run/walk that is the week before race week
 * (race day may come before race week's own sessions); in a goal plan it is
 * the last building week before the taper.
 */
function stepBeforeRace(prog: Program, step: number, toRace: number): number {
  const there = step + Math.max(0, toRace);
  if (!prog.spec || there < prog.ladderWeeks) return Math.max(0, there - 1);
  return Math.max(step, prog.ladderWeeks, step + Math.max(0, toRace - prog.taperWeeks));
}

/** What the runner will have built to by race day, `toRace` weeks away. */
function builtByRace(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, step: number, toRace: number): Built {
  const last = stepBeforeRace(prog, step, toRace);
  return !prog.spec || last < prog.ladderWeeks ? builtAt(profile, prog, last) : builtBeforeTaper(profile, prog, last);
}

/**
 * Hard repeats may be used this week only when they first appeared (or would
 * have, moving on once a week) at least two weeks before the taper starts.
 */
function intervalsAllowed(prog: Program, planWeek: number, toRace: number): boolean {
  const first = prog.quality.findIndex((q) => !isTempo(q));
  if (first < 0) return true;
  const intro = qualityIntroWeeks(prog, first + 1)[first];
  if (intro === undefined) return false;
  return toRace - prog.taperWeeks + 1 + (planWeek - intro) >= INTERVALS_BEFORE_TAPER_WEEKS;
}

/**
 * This week of the program with what the screen needs to explain it. `today`
 * is any day in the week being planned. `profile.step` says where the runner
 * is; when there is a race date the taper and race day follow the calendar,
 * so repeating a week never pushes hard training closer to the race.
 *
 * The pace (one or two weeks a step) and which sessions the runner may be
 * given are read from the profile, where they were fixed when the program
 * started. `mods` is only used for a profile saved before they were stored.
 */
export function planRunWeek(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date): RunWeek {
  const prog = programFor(profile, mods);
  const step = stepOf(profile);
  const monday = mondayOf(today);
  const raceDay = parseDay(profile.raceDate);
  const lighter = profile.lighter === true;
  const noQuality = profile.easyWeek === true;
  // With no race date, the program is over once race week (or the last rung) is behind the runner.
  const finished = !raceDay && isStep(profile.peakStep);
  const toRace = raceDay ? weeksBetween(monday, mondayOf(raceDay)) : finished ? -1 : prog.total - 1 - step;
  const build = prog.ladderWeeks + prog.buildWeeks;
  const inPlan = prog.spec !== null && step >= prog.ladderWeeks;
  const planWeek = step - prog.ladderWeeks;

  let week = Math.min(step + 1, prog.total);
  let of = prog.total;
  if (raceDay) {
    of = Math.max(1, weeksBetween(profile.startedOn, mondayOf(raceDay)) + 1);
    week = Math.max(1, Math.min(of, weeksBetween(profile.startedOn, monday) + 1));
  }
  const stamp = (runs: Draft[]): PlanRun[] => runs.map((r) => ({ ...r, week, of }));
  // With a race date the step stops moving once the taper starts, so the weeks still missing are the building steps never reached.
  const tapering = inPlan && toRace >= 0 && toRace < prog.taperWeeks;
  const weeksShort = raceDay && toRace >= 0 ? Math.max(0, tapering ? build - 1 - step : prog.total - step - (toRace + 1)) : 0;
  // On run/walk in race week, what the runner has built to is last week's rung: or the one before, when a rung was skipped on the way into this week.
  const rungDone = Math.max(0, step - (profile.skippedOn === monday ? 2 : 1));
  const builtNow = !inPlan && toRace === 0 ? builtAt(profile, prog, rungDone) : builtByRace(profile, prog, step, toRace);
  const raceUnready = raceDay !== null && toRace >= 0 && raceMinutes(profile.goal) > RACE_MAX_OF_LONGEST * builtNow.contMin;
  const info = { week, of, lighter: false, raceWeek: false, weeksToRace: toRace >= 0 ? toRace : null, tooClose: weeksShort > 0, weeksShort, raceUnready, limits: NO_LIMITS };

  // The program is over (or race day has passed): keep running at an easy, steady level.
  if (toRace < 0) {
    const peak = isStep(profile.peakStep) ? profile.peakStep : raceDay ? step : build - 1;
    const at = Math.max(0, Math.min(step, peak));
    // The first week after race day is short and easy all through.
    const recovery = raceDay ? toRace === -1 : profile.afterRace === true;
    let runs: Draft[];
    if (!prog.spec || at < prog.ladderWeeks) runs = trainingWeek(profile, prog, at, recovery).runs;
    else {
      const lv = levelAt(profile, prog, at - prog.ladderWeeks);
      runs = recovery ? recoveryRuns(lv, profile.runsPerWeek) : levelRuns(lv, profile.runsPerWeek, CUTBACK, null);
    }
    return { ...info, runs: stamp(runs), phase: 'maintain', cutback: false };
  }

  const raceWeek = toRace === 0 && (raceDay !== null || prog.spec !== null);
  // Race day as a weekday. With no date the race goes on the long-run day.
  const raceDow = raceDayOf(profile) ?? weekdayOr(profile.longRunDay, 5);
  const limits = toRace === 1 ? limitsBefore(raceDow) : NO_LIMITS;

  if (!inPlan) {
    // Race day came while still on run/walk: two normal sessions and the race, with the walk breaks kept.
    const tw = trainingWeek(profile, prog, step, lighter);
    const runs = raceWeek ? [tw.runs[0], tw.runs[1], raceRun(profile.goal, builtAt(profile, prog, rungDone))] : tw.runs;
    return { ...info, runs: stamp(runs), phase: 'run_walk', cutback: false, lighter, raceWeek, limits };
  }

  const spec = prog.spec as GoalSpec;

  if (toRace < spec.taperWeeks) {
    // Taper from the level reached in the last building week.
    const into = spec.taperWeeks - 1 - toRace;
    const lv = levelAt(profile, prog, Math.max(0, raceDay ? planWeek : Math.min(planWeek, prog.buildWeeks - 1)));
    const scale = spec.taper[into];
    if (raceWeek) {
      const easy = Math.max(MIN_EASY_MIN, Math.round(lv.easy * scale));
      const race = raceRun(profile.goal, builtBeforeTaper(profile, prog, raceDay ? step : Math.min(step, build - 1)));
      return { ...info, runs: stamp([steady('easy', easy), steady('easy', easy), race]), phase: 'taper', cutback: false, raceWeek };
    }
    // A tempo session survives the first taper week only if it is sure to land 5 or more days before the race.
    const tempo = prog.quality.find(isTempo) ?? null;
    const keepQuality = lv.q > 0 && !lighter && !noQuality && raceDow + 1 >= QUALITY_TO_RACE_DAYS;
    return { ...info, runs: stamp(levelRuns(lv, profile.runsPerWeek, scale, keepQuality ? tempo : null)), phase: 'taper', cutback: false, limits };
  }

  const tw = trainingWeek(profile, prog, step, lighter, noQuality);
  let runs = tw.runs;
  const easy = runningMinutes(runs[0]);
  // Hard repeats are never brought in for the first time right before the taper: the latest tempo run is used instead.
  if (runs.some((r) => r.kind === 'intervals') && !intervalsAllowed(prog, planWeek, toRace)) {
    const q = levelAt(profile, prog, planWeek).q;
    const tempo = prog.quality.slice(0, Math.max(0, q - 1)).filter(isTempo).pop();
    runs = runs.map((r) => (r.kind === 'intervals' ? (tempo ? qualityRun(tempo, easy) : steady('easy', runningMinutes(r))) : r));
  }
  // The week before race week, when the taper is only race week itself.
  if (toRace === 1) {
    // The same 5-day rule for the tempo or interval session.
    if (raceDow + 1 < QUALITY_TO_RACE_DAYS) runs = runs.map((r) => (isQualityRun(r.kind) ? steady('easy', runningMinutes(r)) : r));
    // The last long run is shortened by the taper when it falls in the last 10 days.
    const longDay = Math.min(weekdayOr(profile.longRunDay, 5), limits.latestLong ?? 6);
    if (7 - longDay + raceDow <= LAST_LONG_WINDOW_DAYS) {
      // Measured from the full long run, so a cutback or lighter week is not cut a second time.
      const tapered = Math.max(MIN_EASY_MIN, Math.round(levelAt(profile, prog, planWeek).long * spec.taper[0]));
      runs = runs.map((r) => (r.kind === 'long' ? steady('long', Math.min(runningMinutes(r), tapered)) : r));
    }
  }
  const phase: RunPhase = toRace === spec.taperWeeks ? 'peak' : tw.phase;
  return { ...info, runs: stamp(runs), phase, cutback: tw.cutback, lighter, limits };
}

/** This week's runs: easy, quality or easy, long, and a fourth easy run for four-day runners. */
export function buildRunWeek(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date): PlanRun[] {
  return planRunWeek(profile, mods, today).runs;
}

/**
 * The longest run without stopping the plan reaches before race day, in
 * minutes. With `tooClose` this lets the screen say how far the build gets.
 */
export function longestRunBeforeRace(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date): number {
  const prog = programFor(profile, mods);
  const step = stepOf(profile);
  const raceDay = parseDay(profile.raceDate);
  const toRace = raceDay ? weeksBetween(mondayOf(today), mondayOf(raceDay)) : prog.total - 1 - step;
  const there = step + Math.max(0, toRace);
  const last = !prog.spec || there < prog.ladderWeeks ? there : stepBeforeRace(prog, step, toRace);
  let best = 0;
  for (let s = step; s <= last; s++) {
    for (const run of trainingWeek(profile, prog, s, false).runs) {
      if (run.kind === 'run_walk') best = Math.max(best, ...run.blocks.flatMap((b) => b.steps.filter((x) => x.kind === 'run').map((x) => x.seconds / 60)));
      else best = Math.max(best, runningMinutes(run));
    }
  }
  return Math.round(best);
}

// ---------- Moving on from last week ----------

/** What happened last week, worked out from the runner's logged sessions by the caller. */
export type LastWeekRuns = {
  /** Runs the plan had last week, and how many were done. */
  planned: number;
  completed: number;
  /** How each completed run felt, for the runs where the runner said. */
  efforts: Effort[];
  /** The long run was logged as hard. */
  longRunHard: boolean;
  /** Whole weeks in a row with no runs, ending with last week. 0 when the runner ran last week. */
  weeksSinceLastRun: number;
  /** Weeks in a row, ending with last week, where every run was done and felt easy. */
  easyWeeks?: number;
};

/** What `advanceRunner` decided, for the screen to explain. */
export type RunAdvance = 'advance' | 'skip_stage' | 'repeat' | 'repeat_lighter' | 'step_back' | 'restart' | 'none';

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Which move last week calls for.
 *  - Most runs done (one missed is fine) and at most one felt hard: move on.
 *    Missed runs are never made up or stacked.
 *  - Fewer than half done, or a week with no runs: repeat the week.
 *  - 2 or 3 weeks off: go back two weeks. 4 or more: start again from about half.
 *  - Two runs felt hard, or the long run did: repeat about 10% lighter with no quality session.
 *  - Two all-easy weeks on run/walk: may skip one rung, never more.
 * Counts that are not numbers never move the runner on.
 */
export function advanceKind(last: LastWeekRuns): Exclude<RunAdvance, 'none'> {
  const idle = Math.max(0, Math.floor(count(last.weeksSinceLastRun) ?? 0));
  if (idle >= 4) return 'restart';
  if (idle >= 2) return 'step_back';
  const completed = count(last.completed);
  const plannedRuns = count(last.planned);
  if (idle >= 1 || completed === null || plannedRuns === null || completed <= 0) return 'repeat';
  const planned = Math.max(1, plannedRuns);
  if (completed / planned < 0.5) return 'repeat';
  const efforts = Array.isArray(last.efforts) ? last.efforts : [];
  if (efforts.filter((e) => e === 'hard').length >= 2 || last.longRunHard) return 'repeat_lighter';
  if (completed < planned - 1 && completed / planned < 0.8) return 'repeat';
  const allEasy = completed >= planned && efforts.length >= completed && efforts.every((e) => e === 'easy');
  return allEasy && (count(last.easyWeeks) ?? 0) >= 2 ? 'skip_stage' : 'advance';
}

/** Time away: 0 for under two weeks, 1 for two or three, 2 for four or more. */
const offTier = (weeks: number) => (weeks >= 4 ? 2 : weeks >= 2 ? 1 : 0);

/**
 * Where to start again after 4 or more weeks off: the latest earlier week
 * with at most about 60% of the running in the last week run. When even the
 * first week of the program is more than that, the runner goes onto the
 * run/walk ladder at the highest rung that is not.
 */
function restartFrom(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, from: number, lastMinutes: number): { step: number; entryRung?: number } {
  const minutes = (s: number) => weekRunningMinutes(trainingWeek(profile, prog, s, false, true).runs);
  const target = lastMinutes * RESTART_SHARE;
  for (let s = from - 1; s >= 0; s--) if (minutes(s) <= target) return { step: s };
  const top = prog.ladderWeeks > 0 ? prog.entry - 1 : RUN_WALK_STAGES.length - 1;
  for (let r = top; r >= 0; r--) {
    const rung = RUN_WALK_STAGES[r];
    if (LADDER_RUNS * rung.reps * rung.runMin <= target) return { step: 0, entryRung: r };
  }
  // Nothing is small enough: the very first rung is the floor.
  return top >= 0 ? { step: 0, entryRung: 0 } : { step: 0 };
}

/**
 * The profile for the week containing `now`, moved on from how last week
 * went. Call once a week; calling again in the same week changes nothing.
 *
 * The pace and the sessions the runner may be given are written onto the
 * profile the first time through (from `mods`, as of the week the program
 * started) and read from there ever after.
 *
 *  - Time off is worked out from the last week actually run, so opening the
 *    app once after N idle weeks gives the same week as opening it every
 *    week. Two or three weeks off: back two weeks, and the first week back
 *    has no tempo or interval run. Four or more: back to at most about 60% of
 *    the last week run, on the run/walk ladder if need be.
 *  - A lighter week is followed by the same week in full before moving on.
 *  - A rung is skipped only at the normal pace, and only after two all-easy
 *    weeks that both came after the last skip.
 *  - With a race date the step stops moving once the taper starts.
 *  - Race week is always left behind, however it went. After it the runner
 *    stays at an easy, steady level no higher than the plan reached (someone
 *    still on run/walk finishes the ladder and stays there).
 */
export function advanceRunner(profile: RunnerProfile, last: LastWeekRuns, now: Date, mods: Partial<RunModifiers> | null = null): RunnerProfile {
  const stepWeek = mondayOf(now);
  if (profile.stepWeek >= stepWeek) return profile;
  const slow = slowOf(profile, mods);
  const quality = qualityOf(profile, mods);
  const prog = programOf(profile, slow, quality);
  const spec = prog.spec;
  const step = stepOf(profile);
  const build = prog.ladderWeeks + prog.buildWeeks;
  const raceDay = parseDay(profile.raceDate);

  // Everything that lasts is kept. What holds for one week only is set again below where it applies.
  // Where an earlier program ended is only kept while the runner is still past the end of it.
  const { lighter: _lighter, easyWeek: _easyWeek, afterRace: _afterRace, off: _off, peakStep: _peakStep, ...kept } = profile;
  const base: RunnerProfile = { ...kept, slow, quality, stepWeek };
  const to = (s: number, extra: Partial<RunnerProfile> = {}): RunnerProfile => ({ ...base, step: Math.min(MAX_RUN_STEP, Math.max(0, s)), ...extra });

  const finished = !raceDay && isStep(profile.peakStep);
  const toRaceOld = raceDay ? weeksBetween(profile.stepWeek, mondayOf(raceDay)) : finished ? -1 : prog.total - 1 - step;
  const toRaceNew = raceDay ? weeksBetween(stepWeek, mondayOf(raceDay)) : null;

  // Is the new week after the program: race day behind the runner, or the program done?
  let cur = step;
  let peak: number | null = isStep(profile.peakStep) ? profile.peakStep : null;
  let maintain = finished || (toRaceNew !== null && toRaceNew < 0);
  let afterRace = false;
  if (!raceDay && !finished && toRaceOld === 0 && spec) {
    // Race week with no race date always ends, however few runs were done.
    maintain = true;
    cur = build - 1;
    peak = build - 1;
    afterRace = true;
  }
  if (maintain) {
    // Steady from here: a runner still on run/walk finishes the ladder, anyone else stays at the level the plan reached.
    if (peak === null) peak = cur < prog.ladderWeeks ? prog.ladderWeeks - 1 : cur;
    cur = Math.max(0, Math.min(cur, peak));
  }
  const lasting: Partial<RunnerProfile> = maintain && peak !== null ? { peakStep: peak } : {};

  const idle = Math.max(0, Math.floor(count(last.weeksSinceLastRun) ?? 0));
  if (idle >= 1) {
    const was = profile.off;
    const seen = was && isStep(was.weeks) ? was.weeks : 0;
    const from = was && seen > 0 && isStep(was.from) ? Math.min(MAX_RUN_STEP, was.from) : cur;
    // The running in the last week that was run: what the plan had for it, race day included.
    const ran = parseDay(profile.stepWeek);
    const minutes =
      was && seen > 0 && isStep(was.minutes)
        ? was.minutes
        : ran
          ? weekRunningMinutes(planRunWeek(profile, mods, ran).runs)
          : weekRunningMinutes(trainingWeek(profile, prog, from, false, true).runs);
    const off = { from, weeks: idle, minutes };
    if (offTier(idle) <= offTier(seen)) return to(cur, { ...lasting, ...(profile.easyWeek ? { easyWeek: true } : {}), off });
    if (offTier(idle) === 1) return to(from - 2, { ...lasting, easyWeek: true, off });
    const again = restartFrom(profile, prog, from, minutes);
    if (again.entryRung === undefined) return to(again.step, { ...lasting, easyWeek: true, off });
    // Back on the ladder: the program is laid out afresh from that rung.
    const laid = programOf({ ...profile, entryRung: again.entryRung }, slow, quality);
    // After the program, the way back up ends where the runner was, counted in the new layout.
    const reached = peak ?? 0;
    const top = maintain ? { peakStep: reached >= prog.ladderWeeks && spec ? laid.ladderWeeks + (reached - prog.ladderWeeks) : laid.ladderWeeks - 1 } : {};
    return to(0, { ...top, entryRung: again.entryRung, easyWeek: true, off });
  }

  const kind = advanceKind(last);
  const moveOn = kind === 'advance' || kind === 'skip_stage';

  if (maintain) {
    // Easy and steady. After time off the level climbs back a week at a time, never past where the plan got to.
    return to(moveOn ? Math.min(cur + 1, peak as number) : cur, { ...lasting, ...(afterRace ? { afterRace: true } : {}) });
  }
  if (kind === 'repeat_lighter') return to(step, { lighter: true });
  if (!moveOn) return to(step, profile.easyWeek ? { easyWeek: true } : {});
  // After a lighter week, the same week in full comes first.
  if (profile.lighter) return to(step);
  // With a race date, the taper and race week follow the calendar and the step waits at the last building week.
  if (spec && step >= prog.ladderWeeks && toRaceNew !== null && toRaceNew < spec.taperWeeks) return to(step);

  if (kind === 'skip_stage' && !slow && step < prog.ladderWeeks) {
    // Both all-easy weeks must come after the last skip.
    const fresh = parseDay(profile.skippedOn) ? weeksBetween(profile.skippedOn as string, profile.stepWeek) + 1 : 2;
    // Only when there is a rung to land on after the one skipped.
    if (fresh >= 2 && step + 2 <= prog.ladderWeeks - 1) return to(step + 2, { skippedOn: stepWeek });
  }
  // The last week of a program with no race in it (the run/walk ladder): the program is done.
  if (!raceDay && step + 1 > prog.total - 1) return to(build - 1, { peakStep: Math.max(0, build - 1) });
  return to(step + 1);
}

// ---------- Which days the runs go on ----------

/** A strength day, as far as placing runs needs to know. Days with squats, deadlifts and the like count as leg days. */
export type StrengthDay = { dayOfWeek: number; exercises?: { name: string }[] };

export type PlacedRun = { run: PlanRun; dayOfWeek: number };

/** A rule the week could not keep. The runs are still placed. */
export type PlacementCompromise =
  /** The long run is not on the day the runner picked. */
  | 'long_run_day'
  /** The long run is earlier than the day picked so it sits at least 4 days before race day. */
  | 'long_run_before_race'
  /** No open day was far enough from race day, so the long run became a short easy run. */
  | 'long_run_eased'
  /** A hard run is the day after a leg day. */
  | 'after_leg_day'
  /** A hard run shares a day with a leg day. */
  | 'on_leg_day'
  /** Two hard runs are on back-to-back days. */
  | 'hard_runs_close'
  /** The tempo or interval run became an easy run of the same length, because it would have sat next to another hard run. */
  | 'quality_made_easy'
  /** No day is left without a run or a lift. */
  | 'no_rest_day';

const COST = {
  late_long_run: 150,
  hard_runs_close: 100,
  long_run_day: 80,
  no_rest_day: 60,
  keep_free: 40,
  after_leg_day: 30,
  on_leg_day: 20,
};

/** A long run with no day far enough from race day becomes an easy run no longer than this. */
const EASED_LONG_MIN = 30;

export type RunPlacement = {
  /** Each run with its day, 0 = Monday ... 6 = Sunday, in day order. A run that had to be made easy is returned as the easy run. */
  placed: PlacedRun[];
  /** Runs there was no open day for. Never dropped silently: show these. */
  unplaced: PlanRun[];
  compromises: PlacementCompromise[];
};

function gap(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 7 - d);
}

function validDays(days: (number | null | undefined)[] | null | undefined): number[] {
  return [...new Set(days ?? [])].filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6);
}

/** Runs that keep their place when there are too few open days: race, long, quality, then easy. */
function keepOrder(kind: RunKind): number {
  return kind === 'race' ? 0 : kind === 'long' ? 1 : isQualityRun(kind) ? 2 : 3;
}

/** The same slot in the program as an easy run of `minutes`. */
function easyInstead(run: PlanRun, minutes: number): PlanRun {
  return { ...steady('easy', minutes), week: run.week, of: run.of };
}

export type PlaceOptions = Partial<PlaceLimits> & {
  /** Race day as a weekday, in the week that has the race. */
  raceDay?: number | null;
  /** Days the runner likes to run. */
  runDays?: number[];
  /** The weekday of last week's last hard run, so a hard run is not put the day after it. */
  prevHardDay?: number | null;
};

/**
 * Put each run on a day of the week (0 = Monday ... 6 = Sunday). One run a
 * day, never on a blacked-out day. Every way of laying the week out is scored
 * and the best one wins, so the result is always the least bad week:
 *  - hard runs (long, tempo, intervals, race) at least 48 hours apart, and
 *    not the day after last week's last hard run (`prevHardDay`);
 *  - the long run on the day the runner picked, and no later than
 *    `latestLong` when race day is near;
 *  - at least one day with no run and no lift;
 *  - hard runs kept off leg days and the day after one. When every strength
 *    day is a leg day that cannot always be done, so easy runs take the days
 *    next to lifting and the hard run goes wherever costs least;
 *  - easy runs may share a day with lifting or sit next to it.
 * A rule that had to give is listed in `compromises`. Two things are changed
 * rather than accepted: a tempo or interval run that could only sit next to
 * another hard run becomes an easy run of the same length, and a long run
 * with no day far enough from race day becomes a short easy run. A run with
 * no open day left is returned in `unplaced`.
 */
export function placeRuns(
  strengthDays: StrengthDay[],
  runs: PlanRun[],
  blackouts: number[] = [],
  longRunDay?: number | null,
  opts: PlaceOptions = {},
): RunPlacement {
  const strength = new Set(validDays(strengthDays.map((d) => d.dayOfWeek)));
  const legs = new Set(validDays(strengthDays.filter((d) => (d.exercises ?? []).some((e) => liftKind(e.name) === 'lower')).map((d) => d.dayOfWeek)));
  const blocked = new Set(validDays(blackouts));
  const raceDay = validDays([opts.raceDay])[0] ?? null;
  const prevHard = validDays([opts.prevHardDay])[0] ?? null;
  const latestLong = validDays([opts.latestLong])[0] ?? null;
  const keepFree = new Set(validDays(opts.keepFree));
  // The day the runner picked, and whether the long run can go there this week.
  const wanted = validDays([longRunDay])[0] ?? null;
  const tooLate = wanted !== null && latestLong !== null && wanted > latestLong;
  const longDay = wanted !== null && !blocked.has(wanted) && !tooLate ? wanted : null;
  const liked = validDays(opts.runDays);
  // Race day is fixed by the calendar, so a blackout does not move it.
  const open = [0, 1, 2, 3, 4, 5, 6].filter((d) => !blocked.has(d) || d === raceDay);

  // With more runs than open days, the least important runs are handed back.
  const order = runs.map((run, i) => ({ run, i })).sort((a, b) => keepOrder(a.run.kind) - keepOrder(b.run.kind) || a.i - b.i);
  const kept = order.slice(0, open.length).sort((a, b) => a.i - b.i);
  const unplaced = order.slice(open.length).sort((a, b) => a.i - b.i).map((x) => x.run);
  let list = kept.map((x) => x.run);

  const standsForLong = (run: PlanRun) => run.kind === 'long' || (run.kind === 'race' && raceDay === null);

  /** Pairs of hard runs on back-to-back days, last week's last hard run included. */
  const closeHard = (days: number[], of: PlanRun[]): number => {
    let n = 0;
    const hard = days.filter((_, i) => isHardRun(of[i].kind));
    for (let i = 0; i < hard.length; i++) {
      for (let j = i + 1; j < hard.length; j++) if (gap(hard[i], hard[j]) < 2) n++;
      if (prevHard !== null && hard[i] + 7 - prevHard < 2) n++;
    }
    return n;
  };
  const lateLong = (days: number[], of: PlanRun[]): boolean => latestLong !== null && of.some((r, i) => r.kind === 'long' && days[i] > latestLong);
  const noRest = (days: number[]): boolean => [0, 1, 2, 3, 4, 5, 6].every((d) => strength.has(d) || days.includes(d));

  const broken = (days: number[], of: PlanRun[]): PlacementCompromise[] => {
    const out = new Set<PlacementCompromise>();
    if (closeHard(days, of) > 0) out.add('hard_runs_close');
    days.forEach((d, i) => {
      if (!isHardRun(of[i].kind)) return;
      if (legs.has(d)) out.add('on_leg_day');
      if (legs.has((d + 6) % 7)) out.add('after_leg_day');
    });
    const long = of.findIndex(standsForLong);
    if (long >= 0 && wanted !== null && days[long] !== wanted) out.add(tooLate && of[long].kind === 'long' ? 'long_run_before_race' : 'long_run_day');
    if (noRest(days)) out.add('no_rest_day');
    return [...out];
  };

  const score = (days: number[], of: PlanRun[]): number => {
    let s = closeHard(days, of) * COST.hard_runs_close;
    days.forEach((d, i) => {
      const run = of[i];
      if (isHardRun(run.kind)) {
        if (legs.has(d)) s += COST.on_leg_day;
        else if (strength.has(d)) s += 6;
        if (legs.has((d + 6) % 7)) s += COST.after_leg_day;
      } else if (strength.has(d)) s += 2;
      // A race with no date stands in for the long run, on the long-run day.
      if (standsForLong(run)) {
        if (run.kind === 'long' && latestLong !== null && d > latestLong) s += COST.late_long_run;
        if (longDay !== null) s += d === longDay ? 0 : COST.long_run_day;
        // Before a race, as late as the race allows.
        else if (run.kind === 'long' && latestLong !== null) s += Math.max(0, latestLong - d) * 4;
        else if (d < 5) s += 5;
      }
      if (keepFree.has(d)) s += COST.keep_free;
      if (liked.length && !liked.includes(d)) s += 8;
      // Light preferences: spread the runs out and keep them in the order given.
      for (let j = i + 1; j < days.length; j++) {
        if (gap(d, days[j]) < 2) s += 3;
        if (days[j] < d) s += 1;
      }
    });
    if (noRest(days)) s += COST.no_rest_day;
    return s;
  };

  const solve = (of: PlanRun[]): number[] | null => {
    let best: number[] | null = null;
    let bestScore = Infinity;
    const days: number[] = [];
    const walk = (i: number) => {
      if (i === of.length) {
        const s = score(days, of);
        if (s < bestScore) {
          bestScore = s;
          best = [...days];
        }
        return;
      }
      const choices = of[i].kind === 'race' && raceDay !== null ? [raceDay] : open;
      for (const d of choices) {
        if (days.includes(d)) continue;
        days.push(d);
        walk(i + 1);
        days.pop();
      }
    };
    walk(0);
    return best;
  };

  let found = solve(list);
  // Only possible when two races claim the same day; hand everything back rather than guess.
  if (!found) return { placed: [], unplaced: [...runs], compromises: [] };
  const changed: PlacementCompromise[] = [];

  // No open day is far enough from race day for the long run: a short easy run instead.
  if (lateLong(found, list)) {
    const eased = list.map((r) => (r.kind === 'long' ? easyInstead(r, Math.min(runningMinutes(r), EASED_LONG_MIN)) : r));
    const again = solve(eased);
    if (again) {
      list = eased;
      found = again;
      changed.push('long_run_eased');
    }
  }
  // Before accepting back-to-back hard days, try the week with the tempo or interval run as an easy run of the same length.
  if (closeHard(found, list) > 0 && list.some((r) => isQualityRun(r.kind))) {
    const eased = list.map((r) => (isQualityRun(r.kind) ? easyInstead(r, runningMinutes(r)) : r));
    const again = solve(eased);
    if (again && closeHard(again, eased) < closeHard(found, list)) {
      list = eased;
      found = again;
      changed.push('quality_made_easy');
    }
  }

  const days = found;
  const placed = list.map((run, i) => ({ run, dayOfWeek: days[i] })).sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  return { placed, unplaced, compromises: [...broken(days, list), ...changed] };
}

/**
 * The rules a week gives up with its runs on the days they are already on.
 * `placeRuns` reports this for the days it chose; this says the same for any
 * other placement, such as one the AI coach chose, so what the screen says is
 * always about the plan as it is.
 */
export function placementCompromises(
  strengthDays: StrengthDay[],
  placed: PlacedRun[],
  longRunDay?: number | null,
  opts: Pick<PlaceOptions, 'raceDay' | 'prevHardDay' | 'latestLong'> = {},
): PlacementCompromise[] {
  const strength = new Set(validDays(strengthDays.map((d) => d.dayOfWeek)));
  const legs = new Set(validDays(strengthDays.filter((d) => (d.exercises ?? []).some((e) => liftKind(e.name) === 'lower')).map((d) => d.dayOfWeek)));
  const raceDay = validDays([opts.raceDay])[0] ?? null;
  const prevHard = validDays([opts.prevHardDay])[0] ?? null;
  const latestLong = validDays([opts.latestLong])[0] ?? null;
  const wanted = validDays([longRunDay])[0] ?? null;
  const tooLate = wanted !== null && latestLong !== null && wanted > latestLong;
  const out = new Set<PlacementCompromise>();

  const hard = placed.filter((p) => isHardRun(p.run.kind)).map((p) => p.dayOfWeek);
  hard.forEach((d, i) => {
    if (hard.some((e, j) => j > i && gap(d, e) < 2)) out.add('hard_runs_close');
    if (prevHard !== null && d + 7 - prevHard < 2) out.add('hard_runs_close');
    if (legs.has(d)) out.add('on_leg_day');
    if (legs.has((d + 6) % 7)) out.add('after_leg_day');
  });
  const long = placed.find((p) => p.run.kind === 'long' || (p.run.kind === 'race' && raceDay === null));
  if (long && wanted !== null && long.dayOfWeek !== wanted) out.add(tooLate && long.run.kind === 'long' ? 'long_run_before_race' : 'long_run_day');
  if ([0, 1, 2, 3, 4, 5, 6].every((d) => strength.has(d) || placed.some((p) => p.dayOfWeek === d))) out.add('no_rest_day');
  return [...out];
}
