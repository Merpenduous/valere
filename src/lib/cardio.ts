// Cardio: which numbers each machine shows, turning typed values into a
// saved entry and back, and the summaries the progress screen shows.
import { mondayOf } from './plan';
import { cleanPlanRun, cleanRunDetail, isRunMachine, PLAN_RUN_MAX_MINUTES } from './run';
import { plannedMinutes, runningMinutes } from './run-program';
import type { CardioEntry, CardioMachine, PlanCardio, RunDetail, WorkoutSession } from './types';

/** The optional numbers a cardio entry can carry (everything but machine, time and run details). */
export type CardioField = Exclude<keyof CardioEntry, 'machine' | 'name' | 'durationSec' | 'run' | 'wasRun'>;

export type FieldSpec = {
  key: CardioField;
  label: string;
  unit: string;
  min: number;
  max: number;
  /** Whole numbers only (heart rate, calories, floors...). */
  integer?: boolean;
};

const HR: FieldSpec = { key: 'avgHeartRate', label: 'Avg heart rate', unit: 'bpm', min: 30, max: 230, integer: true };
const MAX_HR: FieldSpec = { key: 'maxHeartRate', label: 'Max heart rate', unit: 'bpm', min: 30, max: 240, integer: true };
const CAL: FieldSpec = { key: 'calories', label: 'Calories', unit: 'cal', min: 0, max: 5000, integer: true };
const MILES: FieldSpec = { key: 'distance', label: 'Distance', unit: 'mi', min: 0, max: 100 };
const LEVEL: FieldSpec = { key: 'level', label: 'Level', unit: '', min: 0, max: 40 };

export type MachineSpec = {
  id: CardioMachine;
  label: string;
  /** Unit for `distance`. */
  distanceUnit: 'mi' | 'm';
  fields: FieldSpec[];
};

export const MACHINES: MachineSpec[] = [
  {
    id: 'treadmill',
    label: 'Treadmill',
    distanceUnit: 'mi',
    fields: [
      { key: 'inclinePct', label: 'Incline', unit: '%', min: -5, max: 40 },
      MILES,
      HR,
      { key: 'speedMph', label: 'Speed', unit: 'mph', min: 0, max: 25 },
      MAX_HR,
      CAL,
    ],
  },
  {
    id: 'bike',
    label: 'Bike',
    distanceUnit: 'mi',
    fields: [MILES, LEVEL, HR, { key: 'cadenceRpm', label: 'Cadence', unit: 'rpm', min: 0, max: 200, integer: true }, MAX_HR, CAL],
  },
  {
    id: 'elliptical',
    label: 'Elliptical',
    distanceUnit: 'mi',
    fields: [MILES, LEVEL, HR, { key: 'inclinePct', label: 'Incline', unit: '%', min: 0, max: 40 }, MAX_HR, CAL],
  },
  {
    id: 'rower',
    label: 'Rower',
    distanceUnit: 'm',
    fields: [
      { key: 'distance', label: 'Distance', unit: 'm', min: 0, max: 100000, integer: true },
      { key: 'strokeRate', label: 'Stroke rate', unit: 'spm', min: 0, max: 80, integer: true },
      HR,
      { ...LEVEL, label: 'Damper', max: 10 },
      MAX_HR,
      CAL,
    ],
  },
  {
    id: 'stairs',
    label: 'Stair climber',
    distanceUnit: 'mi',
    fields: [{ key: 'floors', label: 'Floors', unit: '', min: 0, max: 2000, integer: true }, LEVEL, HR, MAX_HR, CAL],
  },
  { id: 'outdoor', label: 'Walk or run outside', distanceUnit: 'mi', fields: [MILES, HR, MAX_HR, CAL] },
  { id: 'other', label: 'Other cardio', distanceUnit: 'mi', fields: [MILES, HR, MAX_HR, CAL] },
];

export function machineSpec(id: CardioMachine | string | undefined): MachineSpec {
  return MACHINES.find((m) => m.id === id) ?? MACHINES[MACHINES.length - 1];
}

export function isCardioMachine(id: unknown): id is CardioMachine {
  return MACHINES.some((m) => m.id === id);
}

// ---------- Cardio someone named themselves ----------

export const MAX_CARDIO_NAME = 60;

/** The name on cardio of someone's own, or undefined when it is just its machine. */
export function ownCardioName(e: { machine: CardioMachine; name?: unknown }): string | undefined {
  const name = e.machine === 'other' && typeof e.name === 'string' ? e.name.trim().slice(0, MAX_CARDIO_NAME) : '';
  return name || undefined;
}

/** "Treadmill", or its own name. */
export function cardioLabel(e: { machine: CardioMachine; name?: string }): string {
  return ownCardioName(e) ?? machineSpec(e.machine).label;
}

/** Tells one kind of cardio from another: the machine, or the name for one of someone's own. */
export function cardioKey(e: { machine: CardioMachine; name?: string }): string {
  const name = ownCardioName(e);
  return name ? `other~${name.toLowerCase()}` : e.machine;
}

/** A planned item as the kind of cardio it is logged as. Only the person's own is kept apart by its name. */
export function plannedKind(c: Pick<PlanCardio, 'machine' | 'name' | 'own'>): { machine: CardioMachine; name?: string } {
  return c.machine === 'other' && c.own && c.name !== machineSpec('other').label ? { machine: 'other', name: c.name } : { machine: c.machine };
}

// ---------- Typed values <-> entries ----------

/** What the person has typed for one cardio entry. Strings, so half-typed numbers survive. */
export type CardioForm = {
  machine: CardioMachine;
  /** The name of someone's own cardio, with the machine `other`. */
  name?: string;
  /** Minutes ("30") or minutes and seconds ("32:15"). */
  time: string;
  values: Partial<Record<CardioField, string>>;
  /** Run details that ride along untouched, so editing the numbers of a logged run doesn't erase them. */
  run?: RunDetail | null;
  /** The same, put aside while the entry is something other than a run. */
  wasRun?: RunDetail;
};

/** "32:15" -> 1935, "30" -> 1800, "22.5" -> 1350. Null when it isn't a time. */
export function parseDuration(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const parts = t.split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  let sec: number;
  if (nums.length === 1) sec = nums[0] * 60;
  else if (nums.length === 2) sec = nums[0] * 60 + nums[1];
  else sec = nums[0] * 3600 + nums[1] * 60 + nums[2];
  if (nums.length > 1 && nums.slice(1).some((n) => n >= 60)) return null;
  return Math.round(sec);
}

/** 1935 -> "32:15", 1800 -> "30". */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}:${String(r).padStart(2, '0')}` : String(m);
}

/** 1935 -> "32 min", 5400 -> "1 h 30 min". Rounded to the minute. */
export function minutesLabel(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

export function emptyForm(machine: CardioMachine = 'treadmill'): CardioForm {
  return { machine, time: '', values: {} };
}

/**
 * A form prefilled from Val's plan: the minutes and starting incline. A
 * planned run is logged as that kind of run, typed in by hand.
 */
export function formFromPlan(c: PlanCardio): CardioForm {
  const values: CardioForm['values'] = {};
  const spec = machineSpec(c.machine);
  if (c.inclinePct != null && spec.fields.some((f) => f.key === 'inclinePct')) values.inclinePct = String(c.inclinePct);
  if (c.distance != null && c.distance > 0) values.distance = String(c.distance);
  const form: CardioForm = { machine: spec.id, time: c.minutes > 0 ? String(c.minutes) : '', values };
  if (c.run && isRunMachine(spec.id)) form.run = { kind: c.run.kind, source: 'manual', plannedMinutes: plannedMinutes(c.run), plannedRunMinutes: runningMinutes(c.run) };
  return form;
}

/** What you set on a machine. The rest (heart rate, calories, floors) is what it measured, and is new each time. */
const SETTINGS: CardioField[] = ['inclinePct', 'distance', 'speedMph', 'level'];

/** The last time someone did this kind of cardio as cardio. Runs are left out: they are a different thing on the same machine. */
export function lastPlainCardio(sessions: WorkoutSession[], kind: { machine: CardioMachine; name?: string }): CardioEntry | null {
  const key = cardioKey(kind);
  return cardioEntries(sessions).find((c) => !c.entry.run && cardioKey(c.entry) === key)?.entry ?? null;
}

/**
 * What a planned item starts at when it is opened to log: last time's time,
 * distance and settings, or the plan's when there was no last time. Heart rate
 * and the other measured numbers start empty, so an old one is never saved again.
 */
export function startForm(c: PlanCardio, sessions: WorkoutSession[]): CardioForm {
  const kind = plannedKind(c);
  return formLikeLast(kind, sessions, { ...formFromPlan({ ...c, run: null }), ...kind });
}

/** A form for a kind of cardio with last time's numbers in it, or `otherwise` when there was no last time. */
export function formLikeLast(kind: { machine: CardioMachine; name?: string }, sessions: WorkoutSession[], otherwise: CardioForm = { ...emptyForm(kind.machine), ...(kind.name ? { name: kind.name } : {}) }): CardioForm {
  const last = lastPlainCardio(sessions, kind);
  if (!last) return otherwise;
  const all = toForm(last);
  const values: CardioForm['values'] = {};
  for (const k of SETTINGS) if (all.values[k] !== undefined) values[k] = all.values[k];
  return { machine: all.machine, ...(all.name ? { name: all.name } : {}), time: all.time, values };
}

export function toForm(e: CardioEntry): CardioForm {
  const values: CardioForm['values'] = {};
  for (const f of machineSpec(e.machine).fields) {
    const v = e[f.key];
    if (typeof v === 'number') values[f.key] = String(v);
  }
  const name = ownCardioName(e);
  const form: CardioForm = { machine: machineSpec(e.machine).id, ...(name ? { name } : {}), time: formatDuration(e.durationSec), values };
  if (e.run && isRunMachine(form.machine)) form.run = e.run;
  else if (e.wasRun) form.wasRun = e.wasRun;
  return form;
}

/** The entry to save, or a plain-language reason it can't be saved yet. */
export function fromForm(form: CardioForm): { entry: CardioEntry } | { error: string } {
  const spec = machineSpec(form.machine);
  const durationSec = parseDuration(form.time);
  if (durationSec === null || durationSec <= 0) {
    return { error: ownCardioName(form) ? 'Add how long you did it for, like 30 or 32:15.' : `Add how long you were on the ${spec.label.toLowerCase()}, like 30 or 32:15.` };
  }
  if (durationSec > 10 * 3600) return { error: 'That time looks too long. Check it and try again.' };
  const name = ownCardioName(form);
  const entry: CardioEntry = { machine: spec.id, ...(name ? { name } : {}), durationSec };
  for (const f of spec.fields) {
    const raw = (form.values[f.key] ?? '').trim();
    if (!raw) continue;
    const n = Number(raw);
    const bad = !Number.isFinite(n) || n < f.min || n > f.max || (f.integer && !Number.isInteger(n));
    if (bad) {
      const range = `${f.min} to ${f.max}${f.unit ? ` ${f.unit}` : ''}`;
      return { error: `${f.label} on the ${spec.label.toLowerCase()} should be ${f.integer ? 'a whole number from ' : ''}${range}.` };
    }
    entry[f.key] = n;
  }
  // A run stays a run only outside or on a treadmill.
  if (form.run && isRunMachine(spec.id)) entry.run = form.run;
  else if (form.wasRun) entry.wasRun = form.wasRun;
  return { entry };
}

/**
 * Only the numbers that belong to the machine, so stray fields never reach the
 * database. Run details are checked field by field and kept only for a run
 * outside or on a treadmill.
 */
export function cleanEntry(e: CardioEntry): CardioEntry {
  const spec = machineSpec(e.machine);
  const name = ownCardioName({ machine: spec.id, name: e.name });
  const out: CardioEntry = { machine: spec.id, ...(name ? { name } : {}), durationSec: Math.max(0, Math.round(Number(e.durationSec) || 0)) };
  for (const f of spec.fields) {
    const v = e[f.key];
    if (typeof v === 'number' && Number.isFinite(v)) out[f.key] = v;
  }
  if (isRunMachine(spec.id)) {
    const run = cleanRunDetail(e.run);
    if (run) out.run = run;
  }
  const was = out.run ? null : cleanRunDetail(e.wasRun);
  if (was) out.wasRun = was;
  return out;
}

// ---------- Display ----------

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function distanceLabel(e: Pick<CardioEntry, 'machine' | 'distance'>): string | null {
  if (e.distance == null) return null;
  return `${num(e.distance)} ${machineSpec(e.machine).distanceUnit}`;
}

/** "Treadmill · 30 min · 2.1 mi · 6% incline · 142 bpm" */
export function entrySummary(e: CardioEntry, withMachine = true): string {
  const parts: string[] = [];
  if (withMachine) parts.push(cardioLabel(e));
  parts.push(minutesLabel(e.durationSec));
  const d = distanceLabel(e);
  if (d) parts.push(d);
  if (e.inclinePct != null) parts.push(`${num(e.inclinePct)}% incline`);
  if (e.speedMph != null) parts.push(`${num(e.speedMph)} mph`);
  if (e.level != null) parts.push(`level ${num(e.level)}`);
  if (e.floors != null) parts.push(`${e.floors} floors`);
  if (e.strokeRate != null) parts.push(`${e.strokeRate} spm`);
  if (e.cadenceRpm != null) parts.push(`${e.cadenceRpm} rpm`);
  if (e.avgHeartRate != null) parts.push(`${e.avgHeartRate} bpm`);
  return parts.join(' · ');
}

/** A workout's one-line summary for history: "12 sets · Treadmill 20 min". */
export function sessionSummary(s: WorkoutSession): string {
  const parts: string[] = [];
  if (s.sets.length) parts.push(`${s.sets.length} set${s.sets.length === 1 ? '' : 's'}`);
  for (const c of s.cardio ?? []) parts.push(`${cardioLabel(c)} ${minutesLabel(c.durationSec)}`);
  return parts.join(' · ') || 'No sets';
}

/** Title for a workout that is only cardio: "Treadmill", or "Cardio" for a mix. */
export function cardioTitle(entries: CardioEntry[]): string {
  return new Set(entries.map(cardioKey)).size === 1 ? cardioLabel(entries[0]) : 'Cardio';
}

// ---------- Progress ----------

const finished = (s: WorkoutSession) => s.finishedAt !== null;

export function cardioEntries(sessions: WorkoutSession[]): { entry: CardioEntry; at: string }[] {
  return sessions
    .filter(finished)
    .flatMap((s) => (s.cardio ?? []).map((entry) => ({ entry, at: s.startedAt })))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Cardio minutes per week, oldest first, for weeks with any cardio. */
export function weeklyCardioMinutes(sessions: WorkoutSession[]): { weekStart: string; value: number }[] {
  const byWeek = new Map<string, number>();
  for (const { entry, at } of cardioEntries(sessions)) {
    const wk = mondayOf(new Date(at));
    byWeek.set(wk, (byWeek.get(wk) ?? 0) + entry.durationSec);
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, sec]) => ({ weekStart, value: Math.round(sec / 60) }));
}

export type CardioWeek = { minutes: number; miles: number; sessions: number };

/** This week's cardio. Rower meters count toward miles. */
export function cardioThisWeek(sessions: WorkoutSession[], now = new Date()): CardioWeek {
  const wk = mondayOf(now);
  const week = cardioEntries(sessions).filter((c) => mondayOf(new Date(c.at)) === wk);
  let sec = 0;
  let miles = 0;
  for (const { entry } of week) {
    sec += entry.durationSec;
    if (entry.distance != null) miles += machineSpec(entry.machine).distanceUnit === 'm' ? entry.distance / 1609.344 : entry.distance;
  }
  return { minutes: Math.round(sec / 60), miles: Math.round(miles * 10) / 10, sessions: new Set(week.map((c) => c.at)).size };
}

export type CardioBest = { machine: CardioMachine; name?: string; longestSec: number; farthest: number | null; at: string };

/** Longest time and farthest distance on each machine, most recently used machine first. */
export function cardioBests(sessions: WorkoutSession[]): CardioBest[] {
  const best = new Map<string, CardioBest>();
  for (const { entry, at } of cardioEntries(sessions)) {
    const cur = best.get(cardioKey(entry));
    if (!cur) {
      best.set(cardioKey(entry), { machine: entry.machine, ...(ownCardioName(entry) ? { name: ownCardioName(entry) } : {}), longestSec: entry.durationSec, farthest: entry.distance ?? null, at });
      continue;
    }
    cur.longestSec = Math.max(cur.longestSec, entry.durationSec);
    if (entry.distance != null) cur.farthest = Math.max(cur.farthest ?? 0, entry.distance);
  }
  return [...best.values()];
}

/** The most recent entry on a machine, for "last time" in the logger. */
export function lastCardioOn(sessions: WorkoutSession[], machine: CardioMachine): CardioEntry | null {
  return cardioEntries(sessions).find((c) => c.entry.machine === machine)?.entry ?? null;
}

// ---------- Plans ----------

/** The longest one stretch of plain cardio on a plan may be, in minutes. */
const PLAN_CARDIO_MAX_MINUTES = 120;
const PLAN_CARDIO_MAX_PER_DAY = 3;

/**
 * Cardio in a plan that came back from the AI service or a backup, with
 * anything odd dropped. A planned run is kept only outside or on a treadmill.
 * Plain cardio stops at 120 minutes; an item with a sound planned run may be
 * longer (a half marathon long run is about 130 minutes with its walks, race
 * day about 160), up to the limit planned runs have.
 */
export function cleanPlanCardio(list: unknown): PlanCardio[] {
  if (!Array.isArray(list)) return [];
  const out: PlanCardio[] = [];
  for (const c of list) {
    if (!c || typeof c !== 'object' || !isCardioMachine(c.machine)) continue;
    const distance = cleanGoal(c.machine, c.distance);
    if (typeof c.minutes !== 'number' || !(c.minutes > 0 || (c.minutes === 0 && distance !== null))) continue;
    const run = isRunMachine(c.machine) ? cleanPlanRun(c.run) : null;
    if (c.minutes > (run ? PLAN_RUN_MAX_MINUTES : PLAN_CARDIO_MAX_MINUTES)) continue;
    const item: PlanCardio = {
      machine: c.machine,
      name: typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 60) : machineSpec(c.machine).label,
      // A planned run is as long as its steps say, whatever the item claims.
      minutes: run ? Math.max(1, plannedMinutes(run)) : Math.round(c.minutes),
      inclinePct: typeof c.inclinePct === 'number' ? c.inclinePct : null,
      cue: typeof c.cue === 'string' ? c.cue.slice(0, 200) : '',
    };
    if (run) item.run = run;
    else {
      if (distance !== null) item.distance = distance;
      if (c.first === true) item.first = true;
      if (c.own === true) item.own = true;
    }
    out.push(item);
    if (out.length >= PLAN_CARDIO_MAX_PER_DAY) break;
  }
  return out;
}

/** A distance to reach that fits the machine, or null. */
function cleanGoal(machine: CardioMachine, distance: unknown): number | null {
  const spec = machineSpec(machine).fields.find((f) => f.key === 'distance');
  return spec && typeof distance === 'number' && distance > 0 && distance <= spec.max ? distance : null;
}

/** "20 min", "2 mi", or "20 min · 2 mi": what the plan asks for. */
export function planGoal(c: PlanCardio): string {
  return [c.minutes > 0 ? `${c.minutes} min` : '', c.distance ? `${num(c.distance)} ${machineSpec(c.machine).distanceUnit}` : ''].filter(Boolean).join(' · ');
}

/** What to say about planned cardio next to its goal: the machine when the name doesn't, and the incline. */
export function planCardioDetail(c: PlanCardio): string {
  const label = machineSpec(c.machine).label;
  return [c.name === label || c.machine === 'other' ? '' : label, c.inclinePct != null ? `${num(c.inclinePct)}% incline` : ''].filter(Boolean).join(' · ') || 'Cardio';
}

/** "Treadmill · 12 min · 6% incline" for the plan screen. The machine is left out when it is also the name. */
export function planCardioLabel(c: PlanCardio): string {
  const label = machineSpec(c.machine).label;
  const parts = [c.name === label || c.machine === 'other' ? '' : label, planGoal(c)].filter(Boolean);
  if (c.inclinePct != null) parts.push(`${num(c.inclinePct)}% incline`);
  return parts.join(' · ');
}
