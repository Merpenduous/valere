// Running progress: what the running page and the Running entry on Progress
// show about the runs someone has logged. Pure functions only. Every one that
// depends on today takes `now`, and weeks run Monday to Sunday in local time,
// like everywhere else in the app.
//
// Pace is never saved. It is worked out here each time from a run's time and
// distance, so fixing either in the editor fixes the pace too.
import { mondayOf } from './plan';
import { type LoggedRun, matchWeekRuns, paceSecPerMile, plannedRuns, weekRuns } from './run';
import { dayParts, hasRun } from './run-plan';
import type { PlanDay, RunnerProfile, WeeklyPlan, WorkoutSession } from './types';

/** A local calendar day `days` after the day `d` is in. Goes by the calendar, so a clock change never shifts it. */
function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

/** A real calendar day written as YYYY-MM-DD, at local midnight. Null for anything else. */
function parseDay(iso: unknown): Date | null {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
}

/** When a run started, or null when its date can't be read. */
function startOf(run: Pick<LoggedRun, 'at'>): Date | null {
  const at = new Date(run.at);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The Monday of the week a run was in, or null when its date can't be read. */
function weekOf(run: Pick<LoggedRun, 'at'>): string | null {
  const at = startOf(run);
  return at ? mondayOf(at) : null;
}

const seconds = (run: Pick<LoggedRun, 'durationSec'>) => (Number.isFinite(run.durationSec) && run.durationSec > 0 ? run.durationSec : 0);
const miles = (run: Pick<LoggedRun, 'distanceMi'>) =>
  typeof run.distanceMi === 'number' && Number.isFinite(run.distanceMi) && run.distanceMi > 0 ? run.distanceMi : null;
/** Sums of typed-in miles pick up binary noise (0.1 + 0.2); two places is finer than anyone logs. */
const tidy = (n: number) => Math.round(n * 100) / 100;

// ---------- Week by week ----------

export type RunWeekTotal = {
  /** Monday of the week, as YYYY-MM-DD. */
  weekStart: string;
  /** Miles from the runs that have a distance. */
  miles: number;
  /** Seconds from every run. */
  seconds: number;
  runs: number;
  /** How many of the runs have a distance. */
  withDistance: number;
};

/**
 * The last `weeks` weeks ending with the week `now` is in, oldest first. Weeks
 * with no run are there too, as zeros. Distance comes only from runs that have
 * one; time and the count come from every run.
 */
export function weeklyRunTotals(runs: LoggedRun[], now: Date, weeks = 8): RunWeekTotal[] {
  const n = Math.max(1, Math.floor(weeks));
  const out: RunWeekTotal[] = [];
  const byWeek = new Map<string, RunWeekTotal>();
  for (let i = n - 1; i >= 0; i--) {
    const total: RunWeekTotal = { weekStart: mondayOf(addDays(now, -7 * i)), miles: 0, seconds: 0, runs: 0, withDistance: 0 };
    out.push(total);
    byWeek.set(total.weekStart, total);
  }
  for (const r of runs) {
    const wk = weekOf(r);
    const total = wk ? byWeek.get(wk) : undefined;
    if (!total) continue;
    total.runs += 1;
    total.seconds += seconds(r);
    const mi = miles(r);
    if (mi !== null) {
      total.miles = tidy(total.miles + mi);
      total.withDistance += 1;
    }
  }
  return out;
}

/**
 * Which number the weekly chart shows: miles, unless most of the runs in those
 * weeks have no distance (a treadmill runner who only logs time), when it is time.
 */
export function weeklyChartMetric(weeks: Pick<RunWeekTotal, 'runs' | 'withDistance'>[]): 'distance' | 'time' {
  const runs = weeks.reduce((sum, w) => sum + w.runs, 0);
  const withDistance = weeks.reduce((sum, w) => sum + w.withDistance, 0);
  return runs > 0 && withDistance * 2 < runs ? 'time' : 'distance';
}

// ---------- This week against the plan ----------

/**
 * Runs on this week's plan and how many of them are done, counted exactly
 * the way Today and Plan tick them and the program moves on (`matchWeekRuns`
 * in run.ts). `started` are runs that were logged but stopped well short:
 * not done, not missing. A plan from another week says nothing about this
 * one, so it counts as no planned runs.
 */
export function runWeekStatus(
  plan: Pick<WeeklyPlan, 'days' | 'weekStart'> | null | undefined,
  sessions: WorkoutSession[],
  now: Date,
): { done: number; planned: number; started: number } {
  if (!plan || plan.weekStart !== mondayOf(now)) return { done: 0, planned: 0, started: 0 };
  let done = 0;
  let planned = 0;
  let started = 0;
  for (const m of matchWeekRuns(plannedRuns(plan), weekRuns(sessions, mondayOf(now)))) {
    planned += 1;
    if (m.status === 'done') done += 1;
    if (m.status === 'started') started += 1;
  }
  return { done, planned, started };
}

/** "2 of 3 planned runs done", and "· 1 started" when a run was logged but stopped well short. */
export function runWeekStatusLine(status: { done: number; planned: number; started: number }): string {
  const base = `${Math.min(status.done, status.planned)} of ${status.planned} planned run${status.planned === 1 ? '' : 's'} done`;
  return status.started > 0 ? `${base} · ${status.started} started` : base;
}

/**
 * The next run on this week's plan that has not been done: today's, or the
 * first one later in the week. Null when there is none left, or the plan is
 * not this week's.
 */
export function nextPlannedRun(
  plan: Pick<WeeklyPlan, 'days' | 'weekStart'> | null | undefined,
  sessions: WorkoutSession[],
  now: Date,
): { day: PlanDay; today: boolean } | null {
  if (!plan || plan.weekStart !== mondayOf(now)) return null;
  const today = (now.getDay() + 6) % 7;
  const open = plan.days
    .filter((d) => hasRun(d) && d.dayOfWeek >= today && !dayParts(d, sessions, now, plan).run)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  return open.length ? { day: open[0], today: open[0].dayOfWeek === today } : null;
}

// ---------- Pace ----------

/** Quicker than 4:00 a mile or slower than 30:00 is a typo or a walk, not a pace worth charting. */
export const PACE_MIN_SEC_PER_MI = 4 * 60;
export const PACE_MAX_SEC_PER_MI = 30 * 60;
/** A direction is only given from this many runs of the same broad kind. */
export const PACE_TREND_MIN_RUNS = 4;
/** Paces within 2% of each other are the same pace. */
const PACE_STEADY_SHARE = 0.02;

/**
 * Runs whose paces can fairly be compared. Easy and long runs are both run at
 * an easy pace. Everything else stands alone: a tempo run, a set of intervals
 * and a run/walk session each mean something different by "pace", and a run
 * that was not on the plan could have been any of them.
 */
export type PaceGroup = 'easy' | 'run_walk' | 'tempo' | 'intervals' | 'race' | 'free';

export function paceGroup(kind: LoggedRun['kind']): PaceGroup {
  return kind === 'long' ? 'easy' : kind;
}

const PACE_GROUP_NAMES: Record<PaceGroup, string> = {
  easy: 'easy runs',
  run_walk: 'run and walk sessions',
  tempo: 'tempo runs',
  intervals: 'interval sessions',
  race: 'races',
  free: 'runs',
};

export type PaceDirection = 'quicker' | 'steady' | 'slower';

const PACE_DIRECTION_WORDS: Record<PaceDirection, string> = {
  quicker: 'getting quicker',
  steady: 'holding steady',
  slower: 'a little slower',
};

export type PacePoint = {
  sessionId: string;
  at: string;
  kind: LoggedRun['kind'];
  group: PaceGroup;
  secPerMi: number;
};

export type PaceTrend = {
  /** The most recent runs with a pace, oldest first. */
  points: PacePoint[];
  /** The kind of run the direction is about, or null when there is no direction to give. */
  group: PaceGroup | null;
  direction: PaceDirection | null;
  /** "Your easy runs are getting quicker." Null when there is not enough to go on. */
  line: string | null;
};

function mean(list: number[]): number {
  return list.reduce((sum, n) => sum + n, 0) / list.length;
}

/**
 * Pace over the last `n` runs that have both a time and a distance, oldest
 * first. A pace outside 4:00 to 30:00 a mile is left out here (it stays in the
 * history), and so is a run dated after `now`.
 *
 * A direction is given only when at least four of those runs are the same
 * broad kind (see `PaceGroup`): the earlier half of them is compared with the
 * later half, and a change under 2% is "holding steady". With several kinds to
 * choose from it is the one with the most runs, then the one run most
 * recently. With less than that, nothing is said.
 */
export function paceTrend(runs: LoggedRun[], now: Date, n = 10): PaceTrend {
  const dated: { point: PacePoint; time: number }[] = [];
  for (const r of runs) {
    const at = startOf(r);
    if (!at || at.getTime() > now.getTime()) continue;
    const pace = paceSecPerMile({ durationSec: r.durationSec, distance: r.distanceMi });
    if (pace === null || !Number.isFinite(pace) || pace < PACE_MIN_SEC_PER_MI || pace > PACE_MAX_SEC_PER_MI) continue;
    dated.push({ point: { sessionId: r.sessionId, at: r.at, kind: r.kind, group: paceGroup(r.kind), secPerMi: pace }, time: at.getTime() });
  }
  dated.sort((a, b) => a.time - b.time);
  const points = dated.slice(-Math.max(1, Math.floor(n))).map((d) => d.point);

  // The kind with the most runs; on a tie, the one run most recently.
  let group: PaceGroup | null = null;
  let most = 0;
  const counts = new Map<PaceGroup, number>();
  for (const p of points) counts.set(p.group, (counts.get(p.group) ?? 0) + 1);
  for (let i = points.length - 1; i >= 0; i--) {
    const count = counts.get(points[i].group) ?? 0;
    if (count > most) {
      most = count;
      group = points[i].group;
    }
  }
  if (group === null || most < PACE_TREND_MIN_RUNS) return { points, group: null, direction: null, line: null };

  const same = points.filter((p) => p.group === group).map((p) => p.secPerMi);
  const half = Math.floor(same.length / 2);
  const early = mean(same.slice(0, half));
  const late = mean(same.slice(-half));
  const change = (late - early) / early;
  const direction: PaceDirection = change <= -PACE_STEADY_SHARE ? 'quicker' : change >= PACE_STEADY_SHARE ? 'slower' : 'steady';
  return { points, group, direction, line: `Your ${PACE_GROUP_NAMES[group]} are ${PACE_DIRECTION_WORDS[direction]}.` };
}

// ---------- Bests and totals ----------

export type RunBests = {
  longestTime: { seconds: number; at: string; sessionId: string } | null;
  longestDistance: { miles: number; at: string; sessionId: string } | null;
  mostRunsInWeek: { runs: number; weekStart: string } | null;
  /** Weeks in a row with at least one run, ending this week or last week. */
  streakWeeks: number;
};

/**
 * The runner's bests. On a tie the earlier run keeps the record, and the most
 * recent week keeps "most runs in a week". The streak is not broken by this
 * week's run not having happened yet.
 *
 * There is no "longest stretch without walking" here. A logged run keeps its
 * time, its distance and how many steps of the guided run were done, but not
 * which steps or how long each really lasted, so it would be a guess.
 */
export function runBests(runs: LoggedRun[], now: Date): RunBests {
  const oldestFirst = runs
    .map((run) => ({ run, time: startOf(run)?.getTime() ?? NaN }))
    .filter((x) => !Number.isNaN(x.time))
    .sort((a, b) => a.time - b.time)
    .map((x) => x.run);

  let longestTime: RunBests['longestTime'] = null;
  let longestDistance: RunBests['longestDistance'] = null;
  const perWeek = new Map<string, number>();
  for (const r of oldestFirst) {
    const sec = seconds(r);
    if (sec > 0 && (!longestTime || sec > longestTime.seconds)) longestTime = { seconds: sec, at: r.at, sessionId: r.sessionId };
    const mi = miles(r);
    if (mi !== null && (!longestDistance || mi > longestDistance.miles)) longestDistance = { miles: mi, at: r.at, sessionId: r.sessionId };
    const wk = weekOf(r) as string;
    perWeek.set(wk, (perWeek.get(wk) ?? 0) + 1);
  }

  let mostRunsInWeek: RunBests['mostRunsInWeek'] = null;
  for (const [weekStart, count] of perWeek) {
    if (!mostRunsInWeek || count > mostRunsInWeek.runs || (count === mostRunsInWeek.runs && weekStart > mostRunsInWeek.weekStart)) {
      mostRunsInWeek = { runs: count, weekStart };
    }
  }

  let cursor = now;
  if (!perWeek.has(mondayOf(cursor))) cursor = addDays(cursor, -7);
  let streakWeeks = 0;
  while (perWeek.has(mondayOf(cursor))) {
    streakWeeks += 1;
    cursor = addDays(cursor, -7);
  }

  return { longestTime, longestDistance, mostRunsInWeek, streakWeeks };
}

export type RunTotals = {
  runs: number;
  /** From the runs that have a distance, to one decimal place. */
  miles: number;
  seconds: number;
  /** To one decimal place. */
  hours: number;
  /** How many of the runs have a distance. */
  withDistance: number;
};

/** Every run ever logged, added up. */
export function runTotals(runs: LoggedRun[]): RunTotals {
  let mi = 0;
  let sec = 0;
  let withDistance = 0;
  for (const r of runs) {
    sec += seconds(r);
    const d = miles(r);
    if (d !== null) {
      mi += d;
      withDistance += 1;
    }
  }
  return { runs: runs.length, miles: Math.round(mi * 10) / 10, seconds: sec, hours: Math.round(sec / 360) / 10, withDistance };
}

// ---------- Race day ----------

export type RaceCountdown = {
  raceDate: string;
  /** Calendar days from today to race day. 0 on the day, negative once it has passed. */
  days: number;
  /** Whole weeks to race day. 0 in the last week and afterwards. */
  weeks: number;
  when: 'ahead' | 'today' | 'past';
  /** "9 days to race day", "Race day is today"... */
  label: string;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * How long until race day, or null when there is no race date. Counted in
 * calendar days, so it reads the same at 6 in the morning and 11 at night.
 * Under two weeks out it is given in days; further out in weeks and days.
 */
export function raceCountdown(profile: Pick<RunnerProfile, 'raceDate'> | null | undefined, now: Date): RaceCountdown | null {
  const race = parseDay(profile?.raceDate);
  if (!race) return null;
  const days = Math.round(
    (Date.UTC(race.getFullYear(), race.getMonth(), race.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / (24 * 60 * 60 * 1000),
  );
  const base = { raceDate: profile?.raceDate as string, days, weeks: Math.max(0, Math.floor(days / 7)) };
  if (days < 0) return { ...base, when: 'past', label: 'Race day has passed' };
  if (days === 0) return { ...base, when: 'today', label: 'Race day is today' };
  if (days === 1) return { ...base, when: 'ahead', label: 'Race day is tomorrow' };
  if (days < 14) return { ...base, when: 'ahead', label: `${days} days to race day` };
  const rest = days % 7;
  return { ...base, when: 'ahead', label: `${plural(base.weeks, 'week')}${rest ? ` and ${plural(rest, 'day')}` : ''} to race day` };
}
