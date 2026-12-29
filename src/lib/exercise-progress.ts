// Progress, one exercise at a time: what the Progress tab's picker lists and
// what it shows for the entry that is picked. Pure functions only. Everything
// that depends on today takes `now`, and weeks run Monday to Sunday in local
// time, like everywhere else in the app.
//
// Nothing here is saved. It is all worked out from the workout history each
// time, so fixing a set or a cardio entry in the editor fixes its progress too.
import { cardioBests, cardioEntries, cardioKey, cardioLabel, cardioThisWeek, distanceLabel, entrySummary, minutesLabel, weeklyCardioMinutes } from './cardio';
import { normalizeWords } from './exercise-guides';
import { mondayOf } from './plan';
import { type LoggedRun, paceSecPerMile, runEntries } from './run';
import { paceTrend, runBests, runTotals, type RunWeekTotal, weeklyChartMetric, weeklyRunTotals } from './run-progress';
import type { CardioEntry, CardioMachine, WorkoutSession } from './types';

// ---------- Names ----------

/**
 * One key for every spelling of the same exercise name. It only folds what
 * the how-to guides' word matching already folds: capitals, punctuation,
 * simple plurals, "DB"/"KB"/"BB", "push-ups"/"push ups"/"pushup". So
 * "DB bench press" and "Dumbbell Bench Presses" are one exercise, and
 * "Incline dumbbell bench press" stays its own: a name with a different word
 * in it is never merged, because it may be a different movement.
 */
export function exerciseKey(name: string): string {
  return normalizeWords(name).join(' ');
}

/**
 * Holds that are timed whatever plan they came from. Whole names only: a
 * "Plank shoulder tap" is counted in reps. The plan's own `timed` flags are
 * passed in as well (see `ProgressOptions`), and they are the better source.
 */
const TIMED_HOLDS = new Set(['plank', 'side plank', 'wall sit', 'hollow hold', 'dead hang'].map(exerciseKey));

export type ProgressOptions = {
  /**
   * Names the plan (or a gym scan) marks as timed holds. A logged set only
   * keeps a number, so this is how seconds are told from reps.
   */
  timedNames?: Iterable<string>;
};

// ---------- Strength: one index over the whole history ----------

export type LiftKind = 'weight' | 'reps' | 'time';

/** One workout's best for an exercise. */
export type LiftPoint = {
  sessionId: string;
  at: string;
  /** Top weight in pounds, most reps in one set, or longest hold in seconds. */
  value: number;
  /** For weight: the most reps done at that top weight. Otherwise the same as `value`. */
  reps: number;
};

type LiftGroup = {
  key: string;
  /** The spelling used most recently. */
  label: string;
  lastAt: string;
  /** Where the exercise came in its most recent workout, to order exercises done together. */
  order: number;
  /** Every finished workout with the exercise, oldest first. */
  weighted: LiftPoint[];
  /** Best reps (or seconds) in every finished workout with the exercise, oldest first. */
  counted: LiftPoint[];
};

export type ProgressIndex = {
  sessions: WorkoutSession[];
  lifts: Map<string, LiftGroup>;
  timed: Set<string>;
};

const finished = (s: WorkoutSession) => s.finishedAt !== null;
const time = (iso: string) => {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
};

/**
 * Reads the history once. The picker's list and every exercise's numbers come
 * from this, so opening the picker or changing the exercise never walks the
 * whole history again.
 */
export function buildProgressIndex(sessions: WorkoutSession[], opts: ProgressOptions = {}): ProgressIndex {
  const timed = new Set(TIMED_HOLDS);
  for (const name of opts.timedNames ?? []) {
    const key = typeof name === 'string' ? exerciseKey(name) : '';
    if (key) timed.add(key);
  }
  const done = sessions.filter((s) => finished(s) && time(s.startedAt) !== null).sort((a, b) => (time(a.startedAt) as number) - (time(b.startedAt) as number));
  const lifts = new Map<string, LiftGroup>();
  for (const s of done) {
    // This workout's best for each exercise in it.
    const here = new Map<string, { label: string; order: number; weight: number | null; weightReps: number; count: number }>();
    for (const set of s.sets ?? []) {
      if (!set || typeof set.exercise !== 'string') continue;
      const key = exerciseKey(set.exercise);
      if (!key) continue;
      const reps = Number.isFinite(set.reps) && set.reps > 0 ? set.reps : 0;
      // No weight, or a weight of zero (other apps export bodyweight sets that way), is a bodyweight set.
      const weight = typeof set.weightLb === 'number' && Number.isFinite(set.weightLb) && set.weightLb > 0 ? set.weightLb : null;
      let cur = here.get(key);
      if (!cur) {
        cur = { label: set.exercise.trim(), order: here.size, weight: null, weightReps: 0, count: 0 };
        here.set(key, cur);
      }
      if (reps > cur.count) cur.count = reps;
      if (weight !== null && (cur.weight === null || weight > cur.weight || (weight === cur.weight && reps > cur.weightReps))) {
        cur.weight = weight;
        cur.weightReps = reps;
      }
    }
    for (const [key, cur] of here) {
      let group = lifts.get(key);
      if (!group) {
        group = { key, label: cur.label, lastAt: s.startedAt, order: cur.order, weighted: [], counted: [] };
        lifts.set(key, group);
      }
      group.label = cur.label;
      group.lastAt = s.startedAt;
      group.order = cur.order;
      if (cur.weight !== null) group.weighted.push({ sessionId: s.id, at: s.startedAt, value: cur.weight, reps: cur.weightReps });
      group.counted.push({ sessionId: s.id, at: s.startedAt, value: cur.count, reps: cur.count });
    }
  }
  return { sessions: done, lifts, timed };
}

/** Weight when at least half the workouts with the exercise had a weight on it; otherwise seconds for a hold, or reps. */
function liftKindOf(group: LiftGroup, timed: Set<string>): LiftKind {
  if (group.weighted.length > 0 && group.weighted.length * 2 >= group.counted.length) return 'weight';
  return timed.has(group.key) ? 'time' : 'reps';
}

/** One exercise with every workout's best for it, oldest first, by the measure it goes by. */
export type LiftSeries = { id: string; key: string; label: string; kind: LiftKind; points: LiftPoint[]; lastAt: string };

/** Every strength exercise there is, in no particular order. */
export function liftList(index: ProgressIndex): LiftSeries[] {
  return [...index.lifts.values()].map((g) => {
    const kind = liftKindOf(g, index.timed);
    return { id: liftId(g.key), key: g.key, label: g.label, kind, points: kind === 'weight' ? g.weighted : g.counted, lastAt: g.lastAt };
  });
}

// ---------- The picker ----------

export const RUNNING_ID = 'running';
export const ALL_CARDIO_ID = 'cardio:all';
const liftId = (key: string) => `lift:${key}`;
export const cardioId = (e: { machine: CardioMachine; name?: string }) => `cardio:${cardioKey(e)}`;

export type ProgressEntry = {
  /** Stable across sessions: this is what is remembered on the device. */
  id: string;
  kind: LiftKind | 'running' | 'cardio';
  label: string;
  /** When it was last done. */
  lastAt: string;
  /** Workouts it was done in. */
  sessions: number;
  /** One short line for the list: the best so far. */
  detail: string;
};

/** A cardio entry that is not a logged run: runs have an entry of their own. */
const isPlainCardio = (e: CardioEntry) => !e.run;

/** The history with only the cardio that passes `keep`, so the cardio sums in cardio.ts can be reused as they are. */
function cardioOnly(sessions: WorkoutSession[], keep: (e: CardioEntry) => boolean): WorkoutSession[] {
  const out: WorkoutSession[] = [];
  for (const s of sessions) {
    const cardio = (s.cardio ?? []).filter(keep);
    if (cardio.length) out.push({ ...s, cardio });
  }
  return out;
}

function liftDetail(kind: LiftKind, best: LiftPoint): string {
  if (kind === 'weight') return `Best ${best.value} lb × ${best.reps}`;
  return kind === 'time' ? `Best ${best.value} sec` : `Best ${best.value} reps`;
}

/** The earliest of the highest values: a record stays with the day it was first set. */
function bestOf(points: LiftPoint[], withReps: boolean): LiftPoint | null {
  let best: LiftPoint | null = null;
  for (const p of points) {
    if (!best || p.value > best.value || (withReps && p.value === best.value && p.reps > best.reps)) best = p;
  }
  return best;
}

/**
 * Everything the person has logged, most recently done first: each strength
 * exercise once, "Running" when there is a run, each cardio machine that has
 * something other than a run on it, and "All cardio" when there is more than
 * one of those to add up. Exercises from the same workout keep the order they
 * were done in.
 */
export function listProgressEntries(index: ProgressIndex): ProgressEntry[] {
  const rows: { entry: ProgressEntry; t: number; order: number }[] = [];
  for (const group of index.lifts.values()) {
    const kind = liftKindOf(group, index.timed);
    const points = kind === 'weight' ? group.weighted : group.counted;
    const best = bestOf(points, kind === 'weight');
    rows.push({
      entry: { id: liftId(group.key), kind, label: group.label, lastAt: group.lastAt, sessions: group.counted.length, detail: best ? liftDetail(kind, best) : '' },
      t: time(group.lastAt) as number,
      order: group.order,
    });
  }

  const runs = runEntries(index.sessions);
  if (runs.length) {
    const totals = runTotals(runs);
    rows.push({
      entry: {
        id: RUNNING_ID,
        kind: 'running',
        label: 'Running',
        lastAt: runs[0].at,
        sessions: new Set(runs.map((r) => r.sessionId)).size,
        detail: `${totals.runs} run${totals.runs === 1 ? '' : 's'}${totals.withDistance > 0 ? ` · ${totals.miles} mi` : ''}`,
      },
      t: time(runs[0].at) as number,
      order: 1000,
    });
  }

  const plain = cardioOnly(index.sessions, isPlainCardio);
  const bests = cardioBests(plain);
  for (const b of bests) {
    const count = plain.filter((s) => (s.cardio ?? []).some((e) => cardioKey(e) === cardioKey(b))).length;
    const far = b.farthest ? distanceLabel({ machine: b.machine, distance: b.farthest }) : null;
    rows.push({
      entry: {
        id: cardioId(b),
        kind: 'cardio',
        label: cardioLabel(b),
        lastAt: b.at,
        sessions: count,
        detail: `Longest ${minutesLabel(b.longestSec)}${far ? ` · farthest ${far}` : ''}`,
      },
      t: time(b.at) as number,
      order: 1001,
    });
  }

  if (bests.length + (runs.length ? 1 : 0) > 1) {
    const all = cardioEntries(index.sessions);
    rows.push({
      entry: {
        id: ALL_CARDIO_ID,
        kind: 'cardio',
        label: 'All cardio',
        lastAt: all[0].at,
        sessions: new Set(all.map((c) => c.at)).size,
        detail: 'Every machine and run, added up',
      },
      t: time(all[0].at) as number,
      order: 1002,
    });
  }

  return rows.sort((a, b) => b.t - a.t || a.order - b.order || a.entry.label.localeCompare(b.entry.label)).map((r) => r.entry);
}

/** The picker shows a search box once the list is longer than this. */
export const SEARCH_FROM = 12;

/** Entries whose name has every word typed, in any spelling the names are folded to ("db bench" finds "Dumbbell bench press"). */
export function searchEntries(entries: ProgressEntry[], query: string): ProgressEntry[] {
  const words = normalizeWords(query);
  if (!words.length) return entries;
  return entries.filter((e) => {
    const name = ` ${normalizeWords(e.label).join(' ')}`;
    return words.every((w) => name.includes(` ${w}`));
  });
}

/** The entry to show: the remembered one while it still exists, otherwise the one done most recently. */
export function resolveSelection(entries: ProgressEntry[], savedId: string | null | undefined): string | null {
  if (savedId && entries.some((e) => e.id === savedId)) return savedId;
  return entries[0]?.id ?? null;
}

// ---------- Weeks ----------

/** How many weeks a chart shows at most. */
export const CHART_WEEKS = 12;

function mondayDate(monday: string): Date {
  const [y, m, d] = monday.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addWeeks(monday: string, weeks: number): string {
  const d = mondayDate(monday);
  return mondayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * weeks));
}

function weeksBetween(from: string, to: string): number {
  const a = mondayDate(from);
  const b = mondayDate(to);
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / (7 * 24 * 60 * 60 * 1000));
}

/**
 * The weeks a chart covers, oldest first, every week in between included so a
 * gap looks like a gap. It ends this week while the exercise was done in the
 * last `max` weeks, and otherwise at the last week it was done, so an old
 * favourite still shows its history. Never more than `max` weeks.
 */
export function weekWindow(firstWeek: string, lastWeek: string, now: Date, max = CHART_WEEKS): string[] {
  const n = Math.max(1, Math.floor(max));
  const thisWeek = mondayOf(now);
  const end = weeksBetween(lastWeek, thisWeek) >= 0 && weeksBetween(lastWeek, thisWeek) < n ? thisWeek : lastWeek;
  const count = Math.min(n, Math.max(1, weeksBetween(firstWeek, end) + 1));
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(addWeeks(end, -i));
  return out;
}

export type WeekValue = { weekStart: string; value: number | null };

/** "11/23" under a bar, "Nov 23" read out. */
export const weekShort = (monday: string) => `${Number(monday.slice(5, 7))}/${Number(monday.slice(8, 10))}`;
export const weekSpoken = (monday: string) => mondayDate(monday).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const daySpoken = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** "today", "yesterday", "5 days ago", "3 weeks ago", then the date. Counted in calendar days. */
export function agoLabel(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(at.getFullYear(), at.getMonth(), at.getDate())) / (24 * 60 * 60 * 1000));
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 70) return `${Math.floor(days / 7)} weeks ago`;
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: at.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

// ---------- One strength exercise ----------

export type LiftProgress = {
  id: string;
  label: string;
  kind: LiftKind;
  /** "lb", "reps" or "sec". */
  unit: 'lb' | 'reps' | 'sec';
  /** What each point is, for the chart's heading: "Top weight each week". */
  measure: string;
  /** One point for each workout that counts toward the chart, oldest first. */
  points: LiftPoint[];
  /** The best point of each week in the chart's window, with the empty weeks in between. */
  weeks: WeekValue[];
  latest: LiftPoint;
  best: LiftPoint;
  /** The latest workout is the best so far (and not the only one). */
  latestIsBest: boolean;
  /** Latest against the last workout at least 4 (8) weeks before today. Null without one, or when the exercise has not been done since. */
  change4: number | null;
  change8: number | null;
  /** Latest against the very first workout. Null with only one. */
  sinceFirst: number | null;
  /** Workouts with the exercise in them, weighted or not. */
  sessions: number;
  firstAt: string;
  lastAt: string;
  /** The whole picture in a sentence or two, for screen readers and under the chart. */
  summary: string;
};

function changeSince(points: LiftPoint[], now: Date, weeks: number): number | null {
  const latest = points[points.length - 1];
  // The whole of the day `weeks` weeks ago counts as that far back, whatever time the workout was.
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7 * weeks + 1).getTime();
  if ((time(latest.at) as number) < cutoff) return null;
  let base: LiftPoint | null = null;
  for (const p of points) {
    if ((time(p.at) as number) < cutoff) base = p;
    else break;
  }
  return base && base !== latest ? Math.round((latest.value - base.value) * 100) / 100 : null;
}

/** "+10 lb", "-5 sec", "no change". */
export function changeLabel(change: number, unit: string): string {
  if (change === 0) return 'no change';
  return `${change > 0 ? '+' : '−'}${Math.abs(change)} ${unit}`;
}

const MEASURES: Record<LiftKind, { unit: LiftProgress['unit']; measure: string; noun: string }> = {
  weight: { unit: 'lb', measure: 'Top weight each week', noun: 'top weight' },
  reps: { unit: 'reps', measure: 'Most reps in a set each week', noun: 'best set' },
  time: { unit: 'sec', measure: 'Longest hold each week', noun: 'longest hold' },
};

/** Everything Progress shows for one strength exercise, or null when the id is not in the history. */
export function liftProgress(index: ProgressIndex, id: string, now: Date): LiftProgress | null {
  if (!id.startsWith('lift:')) return null;
  const group = index.lifts.get(id.slice(5));
  if (!group) return null;
  const kind = liftKindOf(group, index.timed);
  const points = kind === 'weight' ? group.weighted : group.counted;
  const { unit, measure, noun } = MEASURES[kind];
  const latest = points[points.length - 1];
  const best = bestOf(points, kind === 'weight') as LiftPoint;

  const byWeek = new Map<string, number>();
  for (const p of points) {
    const wk = mondayOf(new Date(p.at));
    byWeek.set(wk, Math.max(byWeek.get(wk) ?? 0, p.value));
  }
  const weeks = weekWindow(mondayOf(new Date(points[0].at)), mondayOf(new Date(latest.at)), now).map((weekStart) => ({ weekStart, value: byWeek.get(weekStart) ?? null }));

  const sinceFirst = points.length > 1 ? Math.round((latest.value - points[0].value) * 100) / 100 : null;
  const latestIsBest = points.length > 1 && latest.value >= best.value;
  const amount = (p: LiftPoint) => (kind === 'weight' ? `${p.value} lb for ${p.reps}` : `${p.value} ${unit}`);
  const summary =
    points.length === 1
      ? `${group.label}: one workout so far, ${amount(latest)} on ${daySpoken(latest.at)}. Log it again and a trend starts here.`
      : `${group.label}: ${noun} ${amount(latest)} on ${daySpoken(latest.at)}, ${
          sinceFirst === 0 ? 'the same as' : `${changeLabel(sinceFirst as number, unit)} since`
        } your first on ${daySpoken(points[0].at)}. ${latestIsBest ? 'That is your best so far.' : `Your best is ${amount(best)} on ${daySpoken(best.at)}.`}`;

  return {
    id,
    label: group.label,
    kind,
    unit,
    measure,
    points,
    weeks,
    latest,
    best,
    latestIsBest,
    change4: changeSince(points, now, 4),
    change8: changeSince(points, now, 8),
    sinceFirst,
    sessions: group.counted.length,
    firstAt: group.counted[0].at,
    lastAt: group.lastAt,
    summary,
  };
}

// ---------- One cardio machine, or all cardio ----------

/** The latest of a number that isn't in every entry. */
export type Reading = { value: number; at: string; before: number | null };

function latestReading(entries: { entry: CardioEntry; at: string }[], key: 'inclinePct' | 'avgHeartRate'): Reading | null {
  const [now, before] = entries.filter((c) => typeof c.entry[key] === 'number');
  return now ? { value: now.entry[key] as number, at: now.at, before: before ? (before.entry[key] as number) : null } : null;
}

export type CardioProgress = {
  id: string;
  label: string;
  /** The machine, or null for all cardio added up. */
  machine: CardioMachine | null;
  /** Minutes each week, with the empty weeks in between. */
  weeks: WeekValue[];
  thisWeek: { minutes: number; miles: number; sessions: number };
  /** Workouts with this cardio in them. */
  sessions: number;
  lastAt: string;
  latest: CardioEntry;
  /** "Treadmill · 30 min · 2.1 mi · 6% incline", as the history shows it. */
  latestLine: string;
  /** Null for all cardio: machines measure distance differently. */
  longestSec: number | null;
  /** "3.1 mi" or "5000 m", when a distance was ever logged. */
  farthest: string | null;
  /** Seconds per mile of the latest entry with a distance, on a treadmill or outside. */
  latestPaceSecPerMi: number | null;
  /** The incline and the average heart rate, from the latest entry that has each, with the one before it. Null when none has, and for all cardio. */
  incline: Reading | null;
  heartRate: Reading | null;
  /** Each machine's longest and farthest, for all cardio. */
  machines: { key: string; machine: CardioMachine; label: string; longestSec: number; farthest: string | null }[];
  summary: string;
};

/** Everything Progress shows for one cardio machine ("cardio:bike") or for all cardio ("cardio:all"). Null when there is none. */
export function cardioProgress(index: ProgressIndex, id: string, now: Date): CardioProgress | null {
  if (!id.startsWith('cardio:')) return null;
  const which = id.slice(7);
  const all = id === ALL_CARDIO_ID;
  // Runs have their own entry, so a machine's page leaves them out. All cardio counts everything, runs too.
  const sessions = all ? index.sessions : cardioOnly(index.sessions, (e) => isPlainCardio(e) && cardioKey(e) === which);
  const entries = cardioEntries(sessions);
  if (!entries.length) return null;
  const machine = all ? null : entries[0].entry.machine;
  const label = machine ? cardioLabel(entries[0].entry) : 'All cardio';

  const minutes = weeklyCardioMinutes(sessions);
  const byWeek = new Map(minutes.map((w) => [w.weekStart, w.value]));
  const weeks = weekWindow(minutes[0].weekStart, minutes[minutes.length - 1].weekStart, now).map((weekStart) => ({ weekStart, value: byWeek.get(weekStart) ?? null }));

  const bests = cardioBests(sessions);
  const far = (b: (typeof bests)[number]) => (b.farthest ? distanceLabel({ machine: b.machine, distance: b.farthest }) : null);
  const withPace = machine === 'treadmill' || machine === 'outdoor' ? entries.find((c) => paceSecPerMile(c.entry) !== null) : undefined;
  const thisWeek = cardioThisWeek(sessions, now);
  const count = new Set(entries.map((c) => c.at)).size;
  const shown = weeks.filter((w) => w.value !== null);
  const summary =
    count === 1
      ? `${label}: one session so far, ${minutesLabel(entries[0].entry.durationSec)} on ${daySpoken(entries[0].at)}. Log another and a trend starts here.`
      : `${label}: ${thisWeek.minutes} minutes this week. ${shown.length} of the last ${weeks.length} weeks have ${all ? 'cardio' : 'a session'}, ${Math.max(...shown.map((w) => w.value as number))} minutes in the biggest.`;

  return {
    id,
    label,
    machine,
    weeks,
    thisWeek,
    sessions: count,
    lastAt: entries[0].at,
    latest: entries[0].entry,
    latestLine: entrySummary(entries[0].entry, all),
    longestSec: all ? null : (bests[0]?.longestSec ?? null),
    farthest: all ? null : bests[0] ? far(bests[0]) : null,
    latestPaceSecPerMi: withPace ? paceSecPerMile(withPace.entry) : null,
    incline: all ? null : latestReading(entries, 'inclinePct'),
    heartRate: all ? null : latestReading(entries, 'avgHeartRate'),
    machines: all ? bests.map((b) => ({ key: cardioKey(b), machine: b.machine, label: cardioLabel(b), longestSec: b.longestSec, farthest: far(b) })) : [],
    summary,
  };
}

// ---------- Running ----------

export type RunningProgress = {
  id: typeof RUNNING_ID;
  label: 'Running';
  runs: LoggedRun[];
  /** The last 8 weeks ending this week, from run-progress.ts. */
  weeks: RunWeekTotal[];
  /** Miles, unless most runs have no distance: then minutes. */
  metric: 'distance' | 'time';
  thisWeek: RunWeekTotal;
  totals: ReturnType<typeof runTotals>;
  bests: ReturnType<typeof runBests>;
  /** Seconds per mile of the latest run with a distance. */
  latestPaceSecPerMi: number | null;
  /** "Your easy runs are getting quicker." Null when there is not enough to go on. */
  paceLine: string | null;
  lastAt: string;
  summary: string;
};

/** Everything Progress shows for running, built from run-progress.ts. Null with no runs. */
export function runningProgress(index: ProgressIndex, now: Date): RunningProgress | null {
  const runs = runEntries(index.sessions);
  if (!runs.length) return null;
  const weeks = weeklyRunTotals(runs, now);
  const metric = weeklyChartMetric(weeks);
  const thisWeek = weeks[weeks.length - 1];
  const totals = runTotals(runs);
  const trend = paceTrend(runs, now);
  const active = weeks.filter((w) => w.runs > 0).length;
  const amount = (w: RunWeekTotal) => (metric === 'distance' ? `${Math.round(w.miles * 10) / 10} miles` : `${Math.round(w.seconds / 60)} minutes`);
  const summary =
    totals.runs === 1
      ? `Running: one run so far, ${minutesLabel(runs[0].durationSec)} on ${daySpoken(runs[0].at)}. Log another and a trend starts here.`
      : `Running: ${thisWeek.runs === 0 ? 'no runs yet this week' : `${amount(thisWeek)} this week`}. You ran in ${active} of the last ${weeks.length} weeks.${trend.line ? ` ${trend.line}` : ''}`;
  return {
    id: RUNNING_ID,
    label: 'Running',
    runs,
    weeks,
    metric,
    thisWeek,
    totals,
    bests: runBests(runs, now),
    latestPaceSecPerMi: runs.find((r) => r.paceSecPerMi !== null)?.paceSecPerMi ?? null,
    paceLine: trend.line,
    lastAt: runs[0].at,
    summary,
  };
}
