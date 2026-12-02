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
//    10 minutes. Every fourth week is a lighter cutback week at about 80%.
//  - Hard days (long, tempo, intervals, race) are never back to back, and a
//    week has at most one tempo or interval session. There are none at all
//    until the runner can run 30 minutes without stopping.
//  - Every run starts and ends with a 5 minute walk.
//  - People under 16 or 55 and up, and people with sore knees, spend two
//    weeks on each step instead of one.
import { ageFrom, liftKind } from './coach';
import { mondayOf } from './plan';
import type { Effort, OnboardingAnswers, PlanRun, RunAbility, RunBlock, RunGoal, RunKind, RunnerProfile, RunStepKind } from './types';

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

/** Share of the week kept in a cutback week, and in a week repeated lighter. */
const CUTBACK = 0.8;
const LIGHTER = 0.9;
/** Most a week's running time may grow, and most minutes the long run may grow. */
const MAX_WEEKLY_RISE = 1.1;
const MAX_LONG_RISE_MIN = 10;
const WALK_SEC = 5 * 60;
const MIN_EASY_MIN = 10;
/** Days a tempo or interval session must sit before race day. */
const QUALITY_TO_RACE_DAYS = 5;

// ---------- Small helpers ----------

/** What is needed to decide whether someone takes the slower pace. */
export type RunModifiers = Pick<OnboardingAnswers, 'birthYear' | 'limitations'>;

/** Two weeks on each step instead of one: under 16, 55 and up, or sore knees. */
export function isSlowPaced(mods: Partial<RunModifiers> | null | undefined, now: Date): boolean {
  const age = ageFrom(mods?.birthYear, now);
  if (age !== null && (age < 16 || age >= 55)) return true;
  return (mods?.limitations ?? []).includes('knees');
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

function stageRun(stage: RunWalkStage, lighter: boolean): Draft {
  if (stage.walkMin <= 0) return steady('easy', lighter ? Math.round(stage.runMin * LIGHTER) : stage.runMin);
  // A lighter week drops one repeat rather than shaving seconds off each run.
  const reps = lighter ? Math.max(1, stage.reps - 1) : stage.reps;
  return draft('run_walk', [
    {
      reps,
      steps: [
        { kind: 'run', seconds: stage.runMin * 60 },
        { kind: 'walk', seconds: stage.walkMin * 60 },
      ],
    },
  ]);
}

/** Minutes a tempo or interval session needs between the walks: the work plus 5 easy minutes each side. */
function qualityNeed(q: Quality): number {
  return ('tempoMin' in q ? q.tempoMin : q.reps * q.hardMin * 2) + 10;
}

/** The session is as long as an easy run that week, or as long as the work needs if that is more. */
function qualityRun(q: Quality, easyMin: number): Draft {
  const total = Math.max(easyMin, qualityNeed(q));
  const work = qualityNeed(q) - 10;
  const before = one('run', total - work - 5);
  const after = one('run', 5);
  if ('tempoMin' in q) return draft('tempo', [before, one('tempo', q.tempoMin), after]);
  const repeat: RunBlock = {
    reps: q.reps,
    steps: [
      { kind: 'hard', seconds: q.hardMin * 60 },
      { kind: 'recover', seconds: q.hardMin * 60 },
    ],
  };
  return draft('intervals', [before, repeat, after]);
}

function raceRun(goal: RunGoal): Draft {
  const minutes = goal === 'first_5k' ? 40 : GOALS[goal].raceMin;
  return draft('race', [one('run', minutes)], raceMiles(goal));
}

// ---------- The program ----------

type Program = {
  /** First ladder rung (0-based) and weeks spent on each rung. */
  entry: number;
  pace: number;
  /** Weeks on the run/walk ladder before the goal plan. 0 when there is none. */
  ladderWeeks: number;
  /** Weeks in the goal plan after the ladder, taper included. 0 for first_5k. */
  planWeeks: number;
  taperWeeks: number;
  /** Whole program in weeks when there is no race date. */
  total: number;
  spec: GoalSpec | null;
};

function programOf(profile: Pick<RunnerProfile, 'goal' | 'ability'>, slow: boolean): Program {
  const pace = slow ? 2 : 1;
  const onLadder = profile.goal === 'first_5k' || !canRun30(profile.ability);
  const entry = Math.min(RUN_WALK_STAGES.length, Math.max(1, entryStage(profile.ability))) - 1;
  const ladderWeeks = onLadder ? (RUN_WALK_STAGES.length - entry) * pace : 0;
  if (profile.goal === 'first_5k') return { entry, pace, ladderWeeks, planWeeks: 0, taperWeeks: 0, total: ladderWeeks, spec: null };
  const spec = GOALS[profile.goal];
  // At the slower pace every building week is done twice; the taper is not.
  const planWeeks = (spec.weeks - spec.taperWeeks) * pace + spec.taperWeeks;
  return { entry, pace, ladderWeeks, planWeeks, taperWeeks: spec.taperWeeks, total: ladderWeeks + planWeeks, spec };
}

/** How many weeks the whole program takes for this runner when no race date squeezes it. */
export function programWeeks(profile: Pick<RunnerProfile, 'goal' | 'ability'>, mods: Partial<RunModifiers> | null, now: Date): number {
  return programOf(profile, isSlowPaced(mods, now)).total;
}

/** Minutes of the easy runs and the long run, and how many quality sessions have been introduced. */
type Level = { easy: number; long: number; q: number };

const isCutback = (week: number) => week % 4 === 3;

function startLevel(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, spec: GoalSpec, viaLadder: boolean): Level {
  const four = profile.runsPerWeek === 4;
  const strong = !viaLadder && profile.ability === 'run_60min';
  const easy = strong ? (four ? 30 : 35) : four ? 20 : 25;
  return { easy: Math.min(easy, spec.easyCapMin), long: Math.min(strong ? 45 : 30, spec.longCapMin), q: 0 };
}

/** Running minutes in a normal (not cutback) week at this level. */
function levelMinutes(lv: Level, spec: GoalSpec, runs: number): number {
  const quality = lv.q > 0 ? Math.max(lv.easy, qualityNeed(spec.quality[lv.q - 1])) : lv.easy;
  return lv.easy * (runs - 2) + quality + lv.long;
}

/**
 * The level reached in week `week` of the goal plan (0-based), walking forward
 * from the start. Each building week changes one thing: either the next
 * quality session is introduced, or time is added within the 10% limit.
 */
function levelAt(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, week: number): Level {
  const spec = prog.spec as GoalSpec;
  const runs = profile.runsPerWeek;
  const lv = startLevel(profile, spec, prog.ladderWeeks > 0);
  let peak = levelMinutes(lv, spec, runs);
  let building = 0;
  let lastWasQuality = false;
  for (let w = 1; w <= week; w++) {
    if (isCutback(w)) continue;
    building++;
    if (building % prog.pace !== 0) continue;
    if (w >= spec.baseWeeks * prog.pace && lv.q < spec.quality.length && !lastWasQuality) {
      lv.q++;
      lastWasQuality = true;
    } else {
      lastWasQuality = false;
      let room = Math.floor(peak * MAX_WEEKLY_RISE) - levelMinutes(lv, spec, runs);
      const longUp = Math.max(0, Math.min(MAX_LONG_RISE_MIN, spec.longCapMin - lv.long, Math.ceil(room * spec.longShare), room));
      lv.long += longUp;
      room -= longUp;
      const easyUp = Math.max(0, Math.min(Math.floor(room / (runs - 1)), spec.easyCapMin - lv.easy, 5));
      lv.easy += easyUp;
      // Raising the easy runs may not lengthen the quality session, so count what was really used.
      room = Math.floor(peak * MAX_WEEKLY_RISE) - levelMinutes(lv, spec, runs);
      lv.long += Math.max(0, Math.min(MAX_LONG_RISE_MIN - longUp, spec.longCapMin - lv.long, room));
    }
    peak = Math.max(peak, levelMinutes(lv, spec, runs));
  }
  return lv;
}

/** Runs in the order: easy, quality or easy, long, and a fourth easy run for four-day runners. */
function levelRuns(lv: Level, spec: GoalSpec, runs: number, scale: number, quality: Quality | null): Draft[] {
  const easy = Math.max(MIN_EASY_MIN, Math.round(lv.easy * scale));
  const out: Draft[] = [steady('easy', easy), quality ? qualityRun(quality, easy) : steady('easy', easy), steady('long', Math.max(easy, Math.round(lv.long * scale)))];
  if (runs === 4) out.push(steady('easy', easy));
  return out;
}

type TrainingWeek = { runs: Draft[]; phase: 'run_walk' | 'base' | 'build'; cutback: boolean };

/** The plain training week for a step, before any taper or race day is laid over it. */
function trainingWeek(profile: Pick<RunnerProfile, 'ability' | 'runsPerWeek'>, prog: Program, step: number, lighter: boolean): TrainingWeek {
  if (step < prog.ladderWeeks || !prog.spec) {
    const rung = Math.min(RUN_WALK_STAGES.length - 1, prog.entry + Math.floor(step / prog.pace));
    const run = () => stageRun(RUN_WALK_STAGES[rung], lighter);
    return { runs: Array.from({ length: LADDER_RUNS }, run), phase: 'run_walk', cutback: false };
  }
  const week = step - prog.ladderWeeks;
  const lv = levelAt(profile, prog, week);
  const cutback = isCutback(week);
  // Cutback and lighter weeks are easy running only.
  const quality = lv.q > 0 && !cutback && !lighter ? prog.spec.quality[lv.q - 1] : null;
  const scale = (cutback ? CUTBACK : 1) * (lighter ? LIGHTER : 1);
  return { runs: levelRuns(lv, prog.spec, profile.runsPerWeek, scale, quality), phase: lv.q > 0 ? 'build' : 'base', cutback };
}

export type RunPhase = 'run_walk' | 'base' | 'build' | 'peak' | 'taper' | 'maintain';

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
};

function stepOf(profile: Pick<RunnerProfile, 'step'>): number {
  return Number.isFinite(profile.step) ? Math.max(0, Math.floor(profile.step)) : 0;
}

/**
 * This week of the program with what the screen needs to explain it. `today`
 * is any day in the week being planned. `profile.step` says where the runner
 * is; when there is a race date the taper and race day follow the calendar,
 * so repeating a week never pushes hard training closer to the race.
 */
export function planRunWeek(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date): RunWeek {
  const prog = programOf(profile, isSlowPaced(mods, today));
  const step = stepOf(profile);
  const monday = mondayOf(today);
  const raceDay = parseDay(profile.raceDate);
  const lighter = profile.lighter === true;
  const toRace = raceDay ? weeksBetween(monday, mondayOf(raceDay)) : prog.total - 1 - step;

  let week = Math.min(step + 1, prog.total);
  let of = prog.total;
  if (raceDay) {
    of = Math.max(1, weeksBetween(profile.startedOn, mondayOf(raceDay)) + 1);
    week = Math.max(1, Math.min(of, weeksBetween(profile.startedOn, monday) + 1));
  }
  const stamp = (runs: Draft[]): PlanRun[] => runs.map((r) => ({ ...r, week, of }));
  const weeksShort = raceDay && toRace >= 0 ? Math.max(0, prog.total - step - (toRace + 1)) : 0;
  const info = { week, of, lighter: false, raceWeek: false, weeksToRace: toRace >= 0 ? toRace : null, tooClose: weeksShort > 0, weeksShort };

  // The program is over (or race day has passed): keep running at an easy, steady level.
  if (toRace < 0) {
    const last = prog.spec ? prog.ladderWeeks + prog.planWeeks - prog.taperWeeks - 1 : prog.ladderWeeks - 1;
    const at = Math.min(step, Math.max(0, last));
    let runs = trainingWeek(profile, prog, at, false).runs;
    if (prog.spec && at >= prog.ladderWeeks) runs = levelRuns(levelAt(profile, prog, at - prog.ladderWeeks), prog.spec, profile.runsPerWeek, CUTBACK, null);
    return { ...info, runs: stamp(runs), phase: 'maintain', cutback: false };
  }

  const raceWeek = toRace === 0 && (raceDay !== null || prog.spec !== null);
  const onLadder = step < prog.ladderWeeks || !prog.spec;

  if (onLadder) {
    // Race day came while still on run/walk: two normal sessions and the race, with walk breaks as needed.
    const tw = trainingWeek(profile, prog, step, lighter);
    const runs = raceWeek ? [tw.runs[0], tw.runs[1], raceRun(profile.goal)] : tw.runs;
    return { ...info, runs: stamp(runs), phase: 'run_walk', cutback: false, lighter, raceWeek };
  }

  const spec = prog.spec as GoalSpec;
  const planWeek = step - prog.ladderWeeks;

  if (toRace < spec.taperWeeks) {
    // Taper from the level reached in the last building week.
    const into = spec.taperWeeks - 1 - toRace;
    const lv = levelAt(profile, prog, Math.max(0, planWeek - into - 1));
    const scale = spec.taper[into];
    if (raceWeek) {
      const easy = Math.max(MIN_EASY_MIN, Math.round(lv.easy * scale));
      return { ...info, runs: stamp([steady('easy', easy), steady('easy', easy), raceRun(profile.goal)]), phase: 'taper', cutback: false, raceWeek };
    }
    // A tempo session survives the first taper week only if it is sure to land 5 or more days before the race.
    const raceDow = raceDayOf(profile) ?? profile.longRunDay ?? 5;
    const keepQuality = lv.q > 0 && raceDow + 1 >= QUALITY_TO_RACE_DAYS;
    return { ...info, runs: stamp(levelRuns(lv, spec, profile.runsPerWeek, scale, keepQuality ? spec.quality[0] : null)), phase: 'taper', cutback: false };
  }

  const tw = trainingWeek(profile, prog, step, lighter);
  let runs = tw.runs;
  // The week before race week: the same 5-day rule, when the taper is only race week itself.
  if (toRace === 1) {
    const raceDow = raceDayOf(profile) ?? profile.longRunDay ?? 5;
    if (raceDow + 1 < QUALITY_TO_RACE_DAYS) runs = runs.map((r) => (isQualityRun(r.kind) ? steady('easy', runningMinutes(r)) : r));
  }
  const phase: RunPhase = toRace === spec.taperWeeks ? 'peak' : tw.phase;
  return { ...info, runs: stamp(runs), phase, cutback: tw.cutback, lighter };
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
  const prog = programOf(profile, isSlowPaced(mods, today));
  const step = stepOf(profile);
  const raceDay = parseDay(profile.raceDate);
  const toRace = raceDay ? weeksBetween(mondayOf(today), mondayOf(raceDay)) : prog.total - 1 - step;
  const last = step + Math.max(0, toRace - prog.taperWeeks);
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

/**
 * Which move last week calls for.
 *  - Most runs done (one missed is fine) and at most one felt hard: move on.
 *    Missed runs are never made up or stacked.
 *  - Fewer than half done, or a week with no runs: repeat the week.
 *  - 2 or 3 weeks off: go back two weeks. 4 or more: start again from about half.
 *  - Two runs felt hard, or the long run did: repeat about 10% lighter with no quality session.
 *  - Two all-easy weeks on run/walk: may skip one rung, never more.
 */
export function advanceKind(last: LastWeekRuns): Exclude<RunAdvance, 'none'> {
  const idle = Math.max(0, Math.floor(last.weeksSinceLastRun));
  if (idle >= 4) return 'restart';
  if (idle >= 2) return 'step_back';
  if (idle >= 1 || last.completed <= 0) return 'repeat';
  const planned = Math.max(1, last.planned);
  if (last.completed / planned < 0.5) return 'repeat';
  if (last.efforts.filter((e) => e === 'hard').length >= 2 || last.longRunHard) return 'repeat_lighter';
  if (last.completed < planned - 1 && last.completed / planned < 0.8) return 'repeat';
  const allEasy = last.completed >= planned && last.efforts.length >= last.completed && last.efforts.every((e) => e === 'easy');
  return allEasy && (last.easyWeeks ?? 0) >= 2 ? 'skip_stage' : 'advance';
}

/**
 * The profile for the week containing `now`, moved on from how last week
 * went. Call once a week; calling again in the same week changes nothing.
 * Pass the same `mods` as `buildRunWeek` so the slower pace is respected.
 */
export function advanceRunner(profile: RunnerProfile, last: LastWeekRuns, now: Date, mods: Partial<RunModifiers> | null = null): RunnerProfile {
  const stepWeek = mondayOf(now);
  if (profile.stepWeek >= stepWeek) return profile;
  const prog = programOf(profile, isSlowPaced(mods, now));
  const step = stepOf(profile);
  const next = (to: number, lighter = false): RunnerProfile => ({ ...profile, step: Math.max(0, to), stepWeek, lighter });

  switch (advanceKind(last)) {
    case 'restart': {
      // The latest earlier week with about half the running, or the very start.
      const now0 = weekRunningMinutes(trainingWeek(profile, prog, step, false).runs);
      for (let s = step - 1; s > 0; s--) {
        if (weekRunningMinutes(trainingWeek(profile, prog, s, false).runs) <= now0 * 0.55) return next(s);
      }
      return next(0);
    }
    case 'step_back':
      return next(step - 2);
    case 'repeat':
      return next(step);
    case 'repeat_lighter':
      return next(step, true);
    case 'skip_stage': {
      const rung = Math.floor(step / prog.pace);
      const lastRung = prog.ladderWeeks / prog.pace - 1;
      // Only on the ladder, and only when there is a rung to land on after the one skipped.
      if (step < prog.ladderWeeks && rung + 2 <= lastRung) return next((rung + 2) * prog.pace);
      return next(step + 1);
    }
    case 'advance':
      return next(step + 1);
  }
}

// ---------- Which days the runs go on ----------

/** A strength day, as far as placing runs needs to know. Days with squats, deadlifts and the like count as leg days. */
export type StrengthDay = { dayOfWeek: number; exercises?: { name: string }[] };

export type PlacedRun = { run: PlanRun; dayOfWeek: number };

/** A rule the week could not keep. The runs are still placed. */
export type PlacementCompromise =
  /** The long run is not on the day the runner picked. */
  | 'long_run_day'
  /** A hard run is the day after a leg day. */
  | 'after_leg_day'
  /** A hard run shares a day with a leg day. */
  | 'on_leg_day'
  /** Two hard runs are on back-to-back days. */
  | 'hard_runs_close'
  /** No day is left without a run or a lift. */
  | 'no_rest_day';

export type RunPlacement = {
  /** Each run with its day, 0 = Monday ... 6 = Sunday, in day order. */
  placed: PlacedRun[];
  /** Runs there was no open day for. Never dropped silently: show these. */
  unplaced: PlanRun[];
  compromises: PlacementCompromise[];
};

const COST: Record<PlacementCompromise, number> = {
  hard_runs_close: 100,
  long_run_day: 80,
  no_rest_day: 60,
  after_leg_day: 30,
  on_leg_day: 20,
};

function gap(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 7 - d);
}

function validDays(days: number[] | null | undefined): number[] {
  return [...new Set(days ?? [])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
}

/** Runs that keep their place when there are too few open days: race, long, quality, then easy. */
function keepOrder(kind: RunKind): number {
  return kind === 'race' ? 0 : kind === 'long' ? 1 : isQualityRun(kind) ? 2 : 3;
}

/**
 * Put each run on a day of the week (0 = Monday ... 6 = Sunday). One run a
 * day, never on a blacked-out day. Every way of laying the week out is scored
 * and the best one wins, so the result is always the least bad week:
 *  - hard runs (long, tempo, intervals, race) at least 48 hours apart;
 *  - the long run on the day the runner picked;
 *  - at least one day with no run and no lift;
 *  - hard runs kept off leg days and the day after one. When every strength
 *    day is a leg day that cannot always be done, so easy runs take the days
 *    next to lifting and the hard run goes wherever costs least;
 *  - easy runs may share a day with lifting or sit next to it.
 * A rule that had to give is listed in `compromises`. A run with no open day
 * left is returned in `unplaced`.
 */
export function placeRuns(
  strengthDays: StrengthDay[],
  runs: PlanRun[],
  blackouts: number[] = [],
  longRunDay?: number | null,
  opts: { raceDay?: number | null; runDays?: number[] } = {},
): RunPlacement {
  const strength = new Set(validDays(strengthDays.map((d) => d.dayOfWeek)));
  const legs = new Set(validDays(strengthDays.filter((d) => (d.exercises ?? []).some((e) => liftKind(e.name) === 'lower')).map((d) => d.dayOfWeek)));
  const blocked = new Set(validDays(blackouts));
  const raceDay = validDays([opts.raceDay ?? -1])[0] ?? null;
  const longDay = validDays([longRunDay ?? -1]).filter((d) => !blocked.has(d))[0] ?? null;
  const liked = validDays(opts.runDays);
  // Race day is fixed by the calendar, so a blackout does not move it.
  const open = [0, 1, 2, 3, 4, 5, 6].filter((d) => !blocked.has(d) || d === raceDay);

  // With more runs than open days, the least important runs are handed back.
  const order = runs.map((run, i) => ({ run, i })).sort((a, b) => keepOrder(a.run.kind) - keepOrder(b.run.kind) || a.i - b.i);
  const kept = order.slice(0, open.length).sort((a, b) => a.i - b.i);
  const unplaced = order.slice(open.length).sort((a, b) => a.i - b.i).map((x) => x.run);
  const list = kept.map((x) => x.run);

  const broken = (days: number[]): PlacementCompromise[] => {
    const out = new Set<PlacementCompromise>();
    const hard = days.filter((_, i) => isHardRun(list[i].kind));
    for (let i = 0; i < hard.length; i++) {
      for (let j = i + 1; j < hard.length; j++) if (gap(hard[i], hard[j]) < 2) out.add('hard_runs_close');
    }
    for (const d of hard) {
      if (legs.has(d)) out.add('on_leg_day');
      if (legs.has((d + 6) % 7)) out.add('after_leg_day');
    }
    const long = list.findIndex((r) => r.kind === 'long' || (r.kind === 'race' && raceDay === null));
    if (long >= 0 && longDay !== null && days[long] !== longDay) out.add('long_run_day');
    if ([0, 1, 2, 3, 4, 5, 6].every((d) => strength.has(d) || days.includes(d))) out.add('no_rest_day');
    return [...out];
  };

  const score = (days: number[]): number => {
    let s = 0;
    const hard = days.filter((_, i) => isHardRun(list[i].kind));
    for (let i = 0; i < hard.length; i++) {
      for (let j = i + 1; j < hard.length; j++) if (gap(hard[i], hard[j]) < 2) s += COST.hard_runs_close;
    }
    days.forEach((d, i) => {
      const run = list[i];
      if (isHardRun(run.kind)) {
        if (legs.has(d)) s += COST.on_leg_day;
        else if (strength.has(d)) s += 6;
        if (legs.has((d + 6) % 7)) s += COST.after_leg_day;
      } else if (strength.has(d)) s += 2;
      // A race with no date stands in for the long run, on the long-run day.
      if (run.kind === 'long' || (run.kind === 'race' && raceDay === null)) {
        if (longDay !== null) s += d === longDay ? 0 : COST.long_run_day;
        else if (d < 5) s += 5;
      }
      if (liked.length && !liked.includes(d)) s += 8;
      // Light preferences: spread the runs out and keep them in the order given.
      for (let j = i + 1; j < days.length; j++) {
        if (gap(d, days[j]) < 2) s += 3;
        if (days[j] < d) s += 1;
      }
    });
    if ([0, 1, 2, 3, 4, 5, 6].every((d) => strength.has(d) || days.includes(d))) s += COST.no_rest_day;
    return s;
  };

  let best: number[] | null = null;
  let bestScore = Infinity;
  const days: number[] = [];
  const walk = (i: number) => {
    if (i === list.length) {
      const s = score(days);
      if (s < bestScore) {
        bestScore = s;
        best = [...days];
      }
      return;
    }
    const choices = list[i].kind === 'race' && raceDay !== null ? [raceDay] : open;
    for (const d of choices) {
      if (days.includes(d)) continue;
      days.push(d);
      walk(i + 1);
      days.pop();
    }
  };
  walk(0);

  // Only possible when two races claim the same day; hand everything back rather than guess.
  const found = best as number[] | null;
  if (!found) return { placed: [], unplaced: [...runs], compromises: [] };
  const placed = list.map((run, i) => ({ run, dayOfWeek: found[i] })).sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  return { placed, unplaced, compromises: broken(found) };
}
