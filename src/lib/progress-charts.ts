// The numbers behind the charts on Progress: what each column, line and tile
// adds up to for the stretch of time being looked at. Pure functions only, and
// nothing here is saved: fixing a workout, a night or a weigh-in fixes its
// charts. Only what was logged is counted. The one worked-out number, the
// estimated one-rep max, says that it is an estimate wherever it is shown.
import type { BioData, BioEntry, MetricDef } from './biometrics';
import { cardioEntries, cardioLabel, entrySummary, machineSpec, minutesLabel } from './cardio';
import { ALL_CARDIO_ID, cardioId, exerciseKey, type LiftKind, liftList, type ProgressIndex, RUNNING_ID } from './exercise-progress';
import { MAIN_MUSCLES, type Muscle, muscleOf } from './muscles';
import { type Column, columnOf, columnsFor, unitStart, type Window, within } from './progress-range';
import { hasRun } from './run-plan';
import { PACE_MAX_SEC_PER_MI, PACE_MIN_SEC_PER_MI } from './run-progress';
import { type SleepEntry, windowStart } from './sleep';
import type { Span } from './trend-chart';
import type { CardioEntry, Effort, ScannedEquipment, WeeklyPlan, WorkoutSession } from './types';

const DAY = 86_400_000;
const at = (iso: string) => Date.parse(iso);
const round1 = (n: number) => Math.round(n * 10) / 10;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** "1,240", and "12.4k" once it would be too long for a small tile. */
export function amount(n: number): string {
  if (Math.abs(n) >= 100_000) return `${Math.round(n / 1000)}k`;
  if (Math.abs(n) >= 10_000) return `${round1(n / 1000)}k`;
  return Math.round(n).toLocaleString();
}

/** Something that happened at a moment, with how much of it there was. */
export type Point = { id: string; at: string; value: number };

const earliest = (list: { at: string }[]) => (list.length ? Math.min(...list.map((x) => at(x.at))) : null);

/** Adds points up column by column. */
function fill(columns: Column[], points: Point[]): number[] {
  const out = columns.map(() => 0);
  for (const p of points) {
    const i = columnOf(columns, at(p.at));
    if (i >= 0) out[i] += p.value;
  }
  return out;
}

// ---------- This stretch against the one before ----------

/**
 * Whether the stretch before can be compared with at all: someone who only
 * started part-way through it would always look like they had done more since.
 */
export function comparable(w: Window, first: number | null): w is Window & { before: Span } {
  return w.before !== null && first !== null && first <= w.before.start;
}

/** "+3", "−2", "Same". */
export function plusMinus(by: number, unit = ''): string {
  if (by === 0) return 'Same';
  return `${by > 0 ? '+' : '−'}${amount(Math.abs(by))}${unit}`;
}

/** The same for minutes: "+7 h 53 min". */
export function plusMinusTime(minutes: number): string {
  return minutes === 0 ? 'Same' : `${minutes > 0 ? '+' : '−'}${minutesLabel(Math.abs(minutes) * 60)}`;
}

// ---------- Workouts ----------

/** Cardio on its own and anything logged on the spot are extras: counted, but never as one of the plan's workouts (you.ts counts the week the same way). */
export const isExtra = (s: WorkoutSession) => s.extra === true || (s.sets.length === 0 && s.planDayId === null);

export type WorkoutsChart = {
  columns: Column[];
  workouts: number[];
  extras: number[];
  /** Workouts in the whole stretch, without the extras. */
  total: number;
  /** Those against the stretch before, or null when there is nothing fair to compare with. */
  change: number | null;
  /** Workouts a week on the plan they have now. Null for monthly columns, no plan, or a running plan, whose runs count one by one. */
  planned: number | null;
  /** Weeks before this one that reached the plan's number, of how many. */
  met: { weeks: number; of: number } | null;
};

export function workoutsChart(index: ProgressIndex, plan: Pick<WeeklyPlan, 'days'> | null | undefined, w: Window): WorkoutsChart {
  const all = index.sessions.filter((s) => s.sets.length > 0 || (s.cardio?.length ?? 0) > 0 || s.planDayId !== null);
  const points = all.map((s) => ({ id: s.id, at: s.startedAt, value: 1, extra: isExtra(s) }));
  const first = earliest(points);
  const columns = columnsFor(w, first);
  const workouts = fill(columns, points.filter((p) => !p.extra));
  const extras = fill(columns, points.filter((p) => p.extra));
  const count = (s: Span) => points.filter((p) => !p.extra && within(at(p.at), s)).length;
  const total = count(w);
  const planned = w.unit === 'week' && plan?.days.length && !plan.days.some(hasRun) ? plan.days.length : null;
  const whole = columns.map((c, i) => ({ c, n: workouts[i] })).filter((x) => !x.c.current);
  return {
    columns,
    workouts,
    extras,
    total,
    change: comparable(w, first) ? total - count(w.before) : null,
    planned,
    met: planned !== null && whole.length ? { weeks: whole.filter((x) => x.n >= planned).length, of: whole.length } : null,
  };
}

// ---------- Which days ----------

export type DayCell = { key: number; date: Date; lifted: boolean; cardio: boolean; /** After today, or before the first thing they ever logged. */ outside: boolean; lines: string[] };

/** The most weeks the day grid shows: a year of squares would be too small to tap. */
export const GRID_WEEKS = 16;

/** The fewest, so the squares keep a shape. */
const GRID_LEAST = 4;

/** One square for each day, a column for each week, Monday at the top, ending with this week. Days before someone started are left out, not shown as missed. */
export function dayGrid(index: ProgressIndex, w: Window): DayCell[][] {
  const now = new Date(w.end);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const days = new Map<number, { lifted: boolean; cardio: boolean; lines: string[] }>();
  for (const s of index.sessions) {
    const d = new Date(s.startedAt);
    const key = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const cell = days.get(key) ?? { lifted: false, cardio: false, lines: [] };
    if (s.sets.length) cell.lifted = true;
    if (s.cardio?.length) cell.cardio = true;
    if (!s.sets.length && !s.cardio?.length) continue;
    // The workout's name, unless it is only cardio, which says it better itself.
    if (s.sets.length) cell.lines.push(`${s.title}: ${s.sets.length} set${s.sets.length === 1 ? '' : 's'}`);
    for (const c of s.cardio ?? []) cell.lines.push(entrySummary(c));
    days.set(key, cell);
  }
  const first = days.size ? Math.min(...days.keys()) : now.getTime();
  const weeks = Math.min(GRID_WEEKS, Math.max(GRID_LEAST, Math.round((monday.getTime() - unitStart(Math.max(w.start, first), 'week').getTime()) / (7 * DAY)) + 1));
  return Array.from({ length: weeks }, (_, i) =>
    Array.from({ length: 7 }, (_x, d) => {
      const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (weeks - 1 - i) + d);
      const cell = days.get(date.getTime());
      return { key: date.getTime(), date, lifted: cell?.lifted ?? false, cardio: cell?.cardio ?? false, outside: date.getTime() > w.end || date.getTime() < first, lines: cell?.lines ?? [] };
    }),
  );
}

// ---------- Sets, and where they went ----------

const weightOf = (lb: number | null) => (typeof lb === 'number' && Number.isFinite(lb) && lb > 0 ? lb : 0);
const repsOf = (reps: number) => (Number.isFinite(reps) && reps > 0 ? reps : 0);

export type SetsChart = {
  columns: Column[];
  sets: number[];
  /** Weight times reps, added up, in pounds. Bodyweight sets add nothing to it. */
  pounds: number[];
  totalSets: number;
  totalPounds: number;
  setsChange: number | null;
  poundsChange: number | null;
};

export function setsChart(index: ProgressIndex, w: Window): SetsChart {
  const done = index.sessions.filter((s) => s.sets.length > 0).map((s) => ({
    id: s.id,
    at: s.startedAt,
    sets: s.sets.length,
    // A hold's reps are seconds, so its weight is not something that was lifted over and over.
    pounds: sum(s.sets.map((x) => (index.timed.has(exerciseKey(x.exercise)) ? 0 : weightOf(x.weightLb) * repsOf(x.reps)))),
  }));
  const first = earliest(done);
  const columns = columnsFor(w, first);
  const over = (s: Span, of: 'sets' | 'pounds') => sum(done.filter((d) => within(at(d.at), s)).map((d) => d[of]));
  const fair = comparable(w, first);
  return {
    columns,
    sets: fill(columns, done.map((d) => ({ ...d, value: d.sets }))),
    pounds: fill(columns, done.map((d) => ({ ...d, value: d.pounds }))).map(Math.round),
    totalSets: over(w, 'sets'),
    totalPounds: Math.round(over(w, 'pounds')),
    setsChange: fair ? over(w, 'sets') - over(w.before, 'sets') : null,
    poundsChange: fair ? Math.round(over(w, 'pounds') - over(w.before, 'pounds')) : null,
  };
}

export type MuscleShare = { muscle: Muscle; sets: number; /** What was done for it, the most sets first. */ exercises: { name: string; sets: number }[] };

/** Sets for each part of the body, most first. The main parts are there even with none, because a gap is worth seeing. Empty when nothing was lifted. */
export function muscleSets(index: ProgressIndex, w: Window, scanned?: ScannedEquipment[]): MuscleShare[] {
  const byKey = new Map<string, { name: string; sets: number }>();
  for (const s of index.sessions) {
    if (!within(at(s.startedAt), w)) continue;
    for (const x of s.sets) {
      const key = exerciseKey(x.exercise);
      const cur = byKey.get(key);
      // Sessions run oldest first, so this ends on the spelling used last.
      if (cur) Object.assign(cur, { name: x.exercise.trim(), sets: cur.sets + 1 });
      else byKey.set(key, { name: x.exercise.trim(), sets: 1 });
    }
  }
  if (!byKey.size) return [];
  const parts = new Map<Muscle, MuscleShare>(MAIN_MUSCLES.map((m) => [m, { muscle: m, sets: 0, exercises: [] }]));
  for (const e of byKey.values()) {
    const muscle = muscleOf(e.name, scanned);
    const part = parts.get(muscle) ?? { muscle, sets: 0, exercises: [] };
    part.sets += e.sets;
    part.exercises.push(e);
    parts.set(muscle, part);
  }
  for (const p of parts.values()) p.exercises.sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name));
  return [...parts.values()].sort((a, b) => b.sets - a.sets);
}

export type Felt = { easy: number; right: number; hard: number; total: number };

/** How the sets felt, of the ones that were marked. */
export function felt(index: ProgressIndex, w: Window): Felt {
  const out: Record<Effort, number> = { easy: 0, right: 0, hard: 0 };
  for (const s of index.sessions) if (within(at(s.startedAt), w)) for (const x of s.sets) if (x.effort && x.effort in out) out[x.effort]++;
  return { ...out, total: out.easy + out.right + out.hard };
}

// ---------- Each lift ----------

export type LiftRow = {
  id: string;
  label: string;
  kind: LiftKind;
  unit: 'lb' | 'reps' | 'sec';
  /** The best of each workout in the stretch, oldest first. */
  points: Point[];
  latest: number;
  /** The last workout in the stretch against the first one in it. Null with only one. */
  change: number | null;
};

const UNITS: Record<LiftKind, LiftRow['unit']> = { weight: 'lb', reps: 'reps', time: 'sec' };

/** The exercises done in the stretch, the ones done most often first. */
export function liftRows(index: ProgressIndex, w: Window): LiftRow[] {
  return liftList(index)
    .flatMap((l) => {
      const points = l.points.filter((p) => within(at(p.at), w)).map((p) => ({ id: p.sessionId, at: p.at, value: p.value }));
      if (!points.length) return [];
      const latest = points[points.length - 1].value;
      return [{ id: l.id, label: l.label, kind: l.kind, unit: UNITS[l.kind], points, latest, change: points.length > 1 ? Math.round((latest - points[0].value) * 100) / 100 : null }];
    })
    .sort((a, b) => b.points.length - a.points.length || at(b.points[b.points.length - 1].at) - at(a.points[a.points.length - 1].at) || a.label.localeCompare(b.label));
}

/** Past this many reps the estimate says more about stamina than strength. */
const MAX_ESTIMATE_REPS = 10;

/** The most someone could probably lift once, from a set they did (Epley's formula). Null when the set was too long to tell. */
export function estimatedMax(weightLb: number | null, reps: number): number | null {
  const w = weightOf(weightLb);
  if (!w || !(reps >= 1) || reps > MAX_ESTIMATE_REPS) return null;
  return reps === 1 ? w : w * (1 + reps / 30);
}

export type LiftMeasure = 'top' | 'max' | 'total';
export type Measure<M extends string> = { id: M; label: string; def: MetricDef; points: Point[]; /** How a week of workouts becomes one point. */ how: 'mean' | 'max'; note?: string };

const def = (key: string, label: string, unit: string, decimals = 0): MetricDef => ({ key, label, unit, group: 'other', min: 0, max: 1e9, decimals });

/** The lines that can be drawn for one lift, workout by workout. */
export function liftMeasures(index: ProgressIndex, id: string): Measure<LiftMeasure>[] {
  const lift = liftList(index).find((l) => l.id === id);
  if (!lift) return [];
  const top: Point[] = lift.points.map((p) => ({ id: p.sessionId, at: p.at, value: p.value }));
  const max: Point[] = [];
  const total: Point[] = [];
  for (const s of index.sessions) {
    const sets = s.sets.filter((x) => exerciseKey(x.exercise) === lift.key);
    if (!sets.length) continue;
    const guess = Math.max(0, ...sets.map((x) => estimatedMax(x.weightLb, x.reps) ?? 0));
    if (guess > 0) max.push({ id: s.id, at: s.startedAt, value: Math.round(guess) });
    const added = sum(sets.map((x) => (lift.kind === 'weight' ? weightOf(x.weightLb) : 1) * repsOf(x.reps)));
    if (added > 0) total.push({ id: s.id, at: s.startedAt, value: Math.round(added) });
  }
  if (lift.kind === 'weight') {
    return [
      { id: 'top', label: 'Top weight', def: def('top', `${lift.label}, top weight`, 'lb', 1), points: top, how: 'max' },
      {
        id: 'max',
        label: 'Estimated max',
        def: def('max', `${lift.label}, estimated one-rep max`, 'lb'),
        points: max,
        how: 'max',
        note: `An estimate of the most you could lift once, worked out from your sets of ${MAX_ESTIMATE_REPS} reps or fewer (Epley’s formula). It is for seeing the trend, not a weight to try.`,
      },
      { id: 'total', label: 'Weight lifted', def: def('total', `${lift.label}, weight lifted in a workout`, 'lb'), points: total, how: 'mean', note: 'Weight times reps, added up for each workout, as you logged it.' },
    ];
  }
  const unit = UNITS[lift.kind];
  return [
    { id: 'top', label: lift.kind === 'time' ? 'Longest hold' : 'Best set', def: def('top', `${lift.label}, ${lift.kind === 'time' ? 'longest hold' : 'most reps in a set'}`, unit), points: top, how: 'max' },
    { id: 'total', label: lift.kind === 'time' ? 'Total time' : 'Total reps', def: def('total', `${lift.label}, all sets of a workout added up`, unit), points: total, how: 'mean', note: 'Every set of a workout added up.' },
  ];
}

// ---------- Cardio ----------

const isRun = (e: CardioEntry) => !!e.run;
const milesOf = (e: CardioEntry) => (typeof e.distance === 'number' && e.distance > 0 ? (machineSpec(e.machine).distanceUnit === 'm' ? e.distance / 1609.344 : e.distance) : 0);

export type CardioChart = {
  columns: Column[];
  minutes: number[];
  miles: number[];
  totalSec: number;
  totalMiles: number;
  /** Entries in the stretch, and how many of them have a distance. */
  count: number;
  withDistance: number;
  minutesChange: number | null;
  /** Minutes by kind, most first. Runs are a kind of their own. */
  kinds: { id: string; label: string; minutes: number; times: number }[];
};

export function cardioChart(index: ProgressIndex, w: Window): CardioChart {
  const all = cardioEntries(index.sessions);
  const first = earliest(all);
  const columns = columnsFor(w, first);
  const here = all.filter((c) => within(at(c.at), w));
  const kinds = new Map<string, { id: string; label: string; sec: number; times: number }>();
  // Newest first, so a name keeps the spelling used last.
  for (const { entry } of here) {
    const id = isRun(entry) ? RUNNING_ID : cardioId(entry);
    const k = kinds.get(id) ?? { id, label: isRun(entry) ? 'Running' : cardioLabel(entry), sec: 0, times: 0 };
    k.sec += entry.durationSec;
    k.times++;
    kinds.set(id, k);
  }
  const totalSec = sum(here.map((c) => c.entry.durationSec));
  return {
    columns,
    minutes: fill(columns, all.map((c, i) => ({ id: String(i), at: c.at, value: c.entry.durationSec }))).map((s) => Math.round(s / 60)),
    miles: fill(columns, all.map((c, i) => ({ id: String(i), at: c.at, value: milesOf(c.entry) }))).map(round1),
    totalSec,
    totalMiles: round1(sum(here.map((c) => milesOf(c.entry)))),
    count: here.length,
    withDistance: here.filter((c) => milesOf(c.entry) > 0).length,
    minutesChange: comparable(w, first) ? Math.round(totalSec / 60) - Math.round(sum(all.filter((c) => within(at(c.at), w.before)).map((c) => c.entry.durationSec)) / 60) : null,
    kinds: [...kinds.values()].map(({ sec, ...k }) => ({ ...k, minutes: Math.round(sec / 60) })).sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label)),
  };
}

export type CardioMeasure = 'time' | 'distance' | 'pace' | 'heart' | 'incline';

/** The lines that can be drawn for running, one kind of cardio, or all of it. Only ones with something to draw. */
export function cardioMeasures(index: ProgressIndex, id: string): Measure<CardioMeasure>[] {
  const all = id === ALL_CARDIO_ID;
  const entries = cardioEntries(index.sessions).filter(({ entry }) => all || (id === RUNNING_ID ? isRun(entry) : !isRun(entry) && cardioId(entry) === id)).reverse();
  if (!entries.length) return [];
  const label = id === RUNNING_ID ? 'Running' : all ? 'All cardio' : cardioLabel(entries[entries.length - 1].entry);
  const points = (value: (e: CardioEntry) => number | null | undefined): Point[] =>
    entries.flatMap((c, i) => {
      const v = value(c.entry);
      return typeof v === 'number' && Number.isFinite(v) ? [{ id: `${i}`, at: c.at, value: v }] : [];
    });
  const machine = entries[0].entry.machine;
  const meters = !all && machineSpec(machine).distanceUnit === 'm';
  const list: Measure<CardioMeasure>[] = [
    { id: 'time', label: 'Time', def: def('time', `${label}, minutes each time`, 'min'), points: points((e) => Math.round(e.durationSec / 60)), how: 'mean' },
  ];
  // Miles, meters and floors can't share a line, and neither can the paces of a bike and a walk.
  if (!all) {
    list.push({ id: 'distance', label: 'Distance', def: def('distance', `${label}, distance each time`, meters ? 'm' : 'mi', meters ? 0 : 2), points: points((e) => (e.distance ? e.distance : null)), how: 'mean' });
    if (!meters) {
      list.push({
        id: 'pace',
        label: 'Pace',
        def: def('pace', `${label}, minutes a mile`, 'min/mi'),
        // Outside these it is a typo or a bike, not a pace on foot.
        points: points((e) => {
          const pace = e.distance ? e.durationSec / e.distance : null;
          return pace !== null && pace >= PACE_MIN_SEC_PER_MI && pace <= PACE_MAX_SEC_PER_MI ? Math.round(pace) : null;
        }),
        how: 'mean',
        note: 'From the time and distance you logged. Higher on the chart is quicker.',
      });
    }
    list.push({ id: 'incline', label: 'Incline', def: def('incline', `${label}, incline`, '%', 1), points: points((e) => e.inclinePct), how: 'mean' });
  }
  list.push({ id: 'heart', label: 'Heart rate', def: def('heart', `${label}, average heart rate`, 'bpm'), points: points((e) => (e.avgHeartRate ? e.avgHeartRate : null)), how: 'mean', note: 'Your average for each time you logged one. It goes up with effort, heat and tiredness, so look at the same kind of session.' });
  return list.filter((m) => m.id === 'time' || m.points.length > 0);
}

// ---------- Personal bests ----------

export type Best = {
  key: string;
  /** What the picker on the page knows it as. */
  id: string;
  label: string;
  at: string;
  /** "45 lb × 10", "3.4 mi". */
  value: string;
  /** What it beat. */
  was: string;
};

/**
 * Every time a best was beaten, newest first. The first time something is done
 * sets the mark and is not a best itself. A tie is not one either, except the
 * same weight for more reps.
 */
export function personalBests(index: ProgressIndex): Best[] {
  const out: Best[] = [];
  for (const l of liftList(index)) {
    let best = l.points[0];
    for (const p of l.points.slice(1)) {
      if (!(p.value > best.value || (l.kind === 'weight' && p.value === best.value && p.reps > best.reps))) continue;
      const text = (x: typeof p) => (l.kind === 'weight' ? `${x.value} lb × ${x.reps}` : `${x.value} ${UNITS[l.kind]}`);
      if (best.value > 0) out.push({ key: `${l.id}@${p.sessionId}`, id: l.id, label: l.label, at: p.at, value: text(p), was: text(best) });
      best = p;
    }
  }
  const longest = new Map<string, { sec: number; far: number }>();
  for (const [i, { entry, at: when }] of cardioEntries(index.sessions).reverse().entries()) {
    const id = isRun(entry) ? RUNNING_ID : cardioId(entry);
    const label = isRun(entry) ? 'Running' : cardioLabel(entry);
    const unit = machineSpec(entry.machine).distanceUnit;
    const far = entry.distance && entry.distance > 0 ? entry.distance : 0;
    const best = longest.get(id);
    if (!best) {
      longest.set(id, { sec: entry.durationSec, far });
      continue;
    }
    const shown = (d: number) => `${unit === 'm' ? Math.round(d) : Math.round(d * 100) / 100} ${unit}`;
    if (far > best.far) {
      // The first distance ever logged for it only sets the mark.
      if (best.far > 0) out.push({ key: `${id}@far${i}`, id, label: `${label}, farthest`, at: when, value: shown(far), was: shown(best.far) });
      best.far = far;
    }
    if (entry.durationSec > best.sec) {
      // A minute more, or it would read as "30 min, was 30 min".
      if (minutesLabel(entry.durationSec) !== minutesLabel(best.sec)) out.push({ key: `${id}@long${i}`, id, label: `${label}, longest`, at: when, value: minutesLabel(entry.durationSec), was: minutesLabel(best.sec) });
      best.sec = entry.durationSec;
    }
  }
  return out.sort((a, b) => at(b.at) - at(a.at) || a.label.localeCompare(b.label));
}

/** The bests set in a stretch, each exercise once: its latest, against what stood before the stretch began. */
export function bestsIn(bests: Best[], w: Window): Best[] {
  const seen = new Map<string, Best>();
  for (const b of bests) {
    if (!within(at(b.at), w)) continue;
    const kind = `${b.id}|${b.label}`;
    const newer = seen.get(kind);
    if (newer) newer.was = b.was;
    else seen.set(kind, { ...b });
  }
  return [...seen.values()];
}

// ---------- Body numbers ----------

/** The numbers a smart scale works out rather than measures. */
export const ESTIMATED_METRICS = new Set(['bodyFat', 'muscleMass', 'water', 'boneMass']);

/** What can be drawn as one line, the ones with the most readings first after weight. Blood pressure has two numbers and keeps its own chart on Body & health. */
export function bodyMetrics(data: BioData, defs: MetricDef[]): { def: MetricDef; entries: BioEntry[] }[] {
  return defs
    .filter((d) => !d.pair)
    .map((d) => ({ def: d, entries: data.entries.filter((e) => e.metric === d.key) }))
    .filter((m) => m.entries.length >= 1)
    .sort((a, b) => Number(b.def.key === 'weight') - Number(a.def.key === 'weight') || b.entries.length - a.entries.length);
}

// ---------- Sleep ----------

/** The evening a night began, which is the date it is known by. */
const nightAt = (night: string) => windowStart(night);

export type SleepColumn = {
  key: number;
  label: string;
  name: string;
  /** Minutes after 6 PM. Averages when it stands for several nights; null when none was saved. */
  bed: number | null;
  wake: number | null;
  minutes: number | null;
  nights: number;
};

export type SleepChart = {
  columns: SleepColumn[];
  /** What each column is. */
  unit: 'night' | Window['unit'];
  nights: number;
  avgMinutes: number | null;
  /** Average minutes a night against the stretch before. Null without at least three nights in each. */
  change: number | null;
  /** Nights with the rating, and its average out of 5. */
  rested: { avg: number; nights: number } | null;
  /** Hours each night, for the line, dated by the morning. */
  points: Point[];
};

const FEW_NIGHTS = 3;
const mean = (list: number[]) => (list.length ? sum(list) / list.length : null);
export function sleepChart(entries: SleepEntry[], w: Window): SleepChart {
  const nights = entries.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.night) && e.minutes > 0).map((e) => ({ e, start: nightAt(e.night) }));
  // Bed and wake times in minutes after 6 PM on that evening.
  const bed = (n: (typeof nights)[number]) => (n.e.bedtime - n.start) / 60_000;
  const wake = (n: (typeof nights)[number]) => (n.e.wakeTime - n.start) / 60_000;
  const here = nights.filter((n) => within(n.start, w));
  const first = nights.length ? Math.min(...nights.map((n) => n.start)) : null;
  const make = (key: number, label: string, name: string, some: typeof nights): SleepColumn => {
    const r = (v: number | null) => (v === null ? null : Math.round(v));
    return { key, label, name, bed: r(mean(some.map(bed))), wake: r(mean(some.map(wake))), minutes: r(mean(some.map((n) => n.e.minutes))), nights: some.length };
  };
  let columns: SleepColumn[];
  if (w.id === '4w') {
    columns = [];
    const from = new Date(first !== null && first > w.start ? first : w.start);
    // Last night is the newest there can be.
    for (let d = new Date(from.getFullYear(), from.getMonth(), from.getDate()); d.getTime() < w.end - DAY / 4; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      if (next > w.end && !here.some((n) => n.start >= d.getTime())) break;
      columns.push(make(d.getTime(), `${d.getMonth() + 1}/${d.getDate()}`, `Night of ${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`, here.filter((n) => n.start >= d.getTime() && n.start < next)));
    }
  } else {
    columns = columnsFor(w, first).map((c) => make(c.key, c.label, c.name, here.filter((n) => n.start >= c.start && n.start < c.end)));
  }
  const before = w.before ? nights.filter((n) => within(n.start, w.before as Span)) : [];
  const avg = mean(here.map((n) => n.e.minutes));
  const was = mean(before.map((n) => n.e.minutes));
  const rated = here.flatMap((n) => (n.e.rested ? [n.e.rested] : []));
  return {
    columns,
    unit: w.id === '4w' ? 'night' : w.unit,
    nights: here.length,
    avgMinutes: avg === null ? null : Math.round(avg),
    change: avg !== null && was !== null && here.length >= FEW_NIGHTS && before.length >= FEW_NIGHTS ? Math.round(avg) - Math.round(was) : null,
    rested: rated.length ? { avg: round1(mean(rated) as number), nights: rated.length } : null,
    points: nights.map((n) => ({ id: n.e.night, at: new Date(n.e.wakeTime).toISOString(), value: n.e.minutes })),
  };
}

/** Minutes after 6 PM as a clock time, in the phone's own style. */
export function clockAfterSix(minutes: number, short = false): string {
  const d = new Date(2026, 0, 1, 18, 0);
  d.setMinutes(d.getMinutes() + Math.round(minutes));
  const text = d.toLocaleTimeString([], short ? { hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
  // "11 PM" becomes "11p" beside a chart.
  return short ? text.replace(/\s?([AP])M$/i, (_m, x: string) => x.toLowerCase()) : text;
}

/** Hours marks for the bed and wake chart: every 2, 3 or 4 hours around the columns there are. */
export function sleepScale(columns: SleepColumn[]): { low: number; high: number; ticks: number[] } {
  const some = columns.flatMap((c) => (c.bed !== null && c.wake !== null ? [c.bed, c.wake] : []));
  const [min, max] = some.length ? [Math.min(...some), Math.max(...some)] : [240, 780];
  const every = max - min > 16 * 60 ? 240 : max - min > 10 * 60 ? 180 : 120;
  const low = Math.floor(min / every) * every;
  const high = Math.ceil(max / every) * every;
  return { low, high, ticks: Array.from({ length: Math.round((high - low) / every) + 1 }, (_, i) => low + i * every) };
}

// ---------- Column heights ----------

/** Round marks from zero up to a little over the tallest column. */
export function countScale(values: number[], least = 1): { high: number; ticks: number[] } {
  const max = Math.max(least, ...values);
  const rough = max / 3;
  const ten = 10 ** Math.floor(Math.log10(rough));
  let every = [1, 2, 2.5, 5, 10].map((m) => m * ten).find((x) => x >= rough - 1e-9) as number;
  // Workouts and sets don't come in halves.
  if (max <= 6) every = max <= 4 ? 1 : 2;
  const n = Math.ceil(max / every - 1e-9);
  return { high: n * every, ticks: Array.from({ length: n + 1 }, (_, i) => Math.round(i * every * 100) / 100) };
}

