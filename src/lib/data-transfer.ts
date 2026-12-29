// Import and export of workout history.
//
// Export: a Valere backup (JSON, everything, restores exactly) and a
// spreadsheet (CSV, one row per set or cardio stretch).
// Import: a Valere backup or CSV, a Strong CSV export, a Hevy CSV export, or
// any spreadsheet with date, exercise, weight and reps columns.
//
// Everything here is pure, so it is tested without a phone.
import { cleanEntry, cleanPlanCardio, ownCardioName } from './cardio';
import { isValidPlan } from './plan';
import { cleanRunnerProfile, isRunMachine, paceSecPerMile, restoredRunnerProfile } from './run';
import type {
  CardioEntry,
  CardioMachine,
  Effort,
  LoggedSet,
  OnboardingAnswers,
  PlanDay,
  PlanExercise,
  Profile,
  RunDetail,
  RunnerProfile,
  WeeklyPlan,
  WorkoutSession,
} from './types';

// ---------- CSV ----------

/** Splits CSV text into rows. Handles quotes, doubled quotes, newlines in quotes, and , ; or tab. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n/) === -1 ? src.length : src.search(/\r?\n/));
  const delim = pickDelimiter(firstLine);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') {
      quoted = true;
    } else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

function pickDelimiter(line: string): string {
  const count = (d: string) => line.split(d).length - 1;
  const options = [',', ';', '\t'];
  return options.reduce((best, d) => (count(d) > count(best) ? d : best), ',');
}

// A spreadsheet runs a cell that starts with = + - or @ as a formula, and some treat a leading tab or
// line break the same way, so a note like "=HYPERLINK(...)" typed into the app could run on the computer
// of whoever opens the export. OWASP's advice for CSV injection is followed here: put a single quote in
// front of such a cell, wrap it in double quotes, and double any quotes inside it.
//
// Leading spaces are looked past because some spreadsheets trim them, and leading single quotes are
// looked past so that taking one quote back off on import always gives back exactly what was typed.
const FORMULA_START = /^'*(?:[\t\r\n]|\s*[=+\-@])/;

/** Text made safe to open in a spreadsheet. Text that can't run as a formula comes back unchanged. */
export function guardCsvText(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** Undoes guardCsvText. Only a quote that guardCsvText would have added is taken off. */
export function unguardCsvText(text: string): string {
  return text.startsWith("'") && FORMULA_START.test(text.slice(1)) ? text.slice(1) : text;
}

/** Text is guarded against running as a formula. Numbers are written as they are, so -5 stays a number. */
function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  const s = guardCsvText(v);
  return s !== v || /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows to CSV text. Pass numbers as numbers: every string cell is treated as text and guarded. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------- Export ----------

export const BACKUP_KIND = 'valere-backup';

export type Backup = {
  kind: typeof BACKUP_KIND;
  version: 1;
  exportedAt: string;
  profile: Profile | null;
  plan: WeeklyPlan | null;
  sessions: WorkoutSession[];
};

export function buildBackup(
  data: { profile: Profile | null; plan: WeeklyPlan | null; sessions: WorkoutSession[] },
  now = new Date(),
): Backup {
  return {
    kind: BACKUP_KIND,
    version: 1,
    exportedAt: now.toISOString(),
    profile: data.profile,
    plan: data.plan,
    sessions: [...data.sessions].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
  };
}

export const CSV_HEADER = [
  'Date',
  'Workout',
  'Type',
  'Exercise',
  'Set',
  'Weight (lb)',
  'Reps',
  'Effort',
  'Minutes',
  'Distance',
  'Distance unit',
  'Incline (%)',
  'Speed (mph)',
  'Level',
  'Avg heart rate',
  'Max heart rate',
  'Calories',
  'Floors',
  'Stroke rate',
  'Cadence (rpm)',
  // Added for runs. New columns go at the end so older files still line up.
  'Run type',
  'Pace (min/mi)',
  'Notes',
] as const;

const MACHINE_LABEL: Record<CardioMachine, string> = {
  treadmill: 'Treadmill',
  bike: 'Bike',
  elliptical: 'Elliptical',
  rower: 'Rower',
  stairs: 'Stairs',
  outdoor: 'Outdoor',
  other: 'Other cardio',
};

const RUN_TYPE_LABEL: Record<RunDetail['kind'], string> = {
  run_walk: 'Run/walk',
  easy: 'Easy run',
  long: 'Long run',
  tempo: 'Tempo run',
  intervals: 'Intervals',
  race: 'Race',
  free: 'Run',
};

/** "Long run" or "long" -> 'long'. Null when the cell isn't a kind of run. */
function runKindFrom(raw: string | undefined): RunDetail['kind'] | null {
  const t = raw?.trim().toLowerCase();
  if (!t) return null;
  const hit = (Object.entries(RUN_TYPE_LABEL) as [RunDetail['kind'], string][]).find(([kind, label]) => kind === t || label.toLowerCase() === t);
  return hit?.[0] ?? null;
}

/**
 * One row per set and per cardio stretch, oldest first. Opens in any spreadsheet and imports back.
 * A run adds how it felt, its type, its pace (worked out from time and distance) and its notes.
 */
export function sessionsToCsv(sessions: WorkoutSession[]): string {
  const rows: (string | number | null | undefined)[][] = [[...CSV_HEADER]];
  const sorted = [...sessions].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const s of sorted) {
    const date = localStamp(s.startedAt);
    for (const set of s.sets) {
      rows.push([date, s.title, 'Strength', set.exercise, set.setIndex + 1, set.weightLb, set.reps, set.effort ?? '']);
    }
    for (const c of s.cardio ?? []) {
      const pace = paceSecPerMile(c);
      rows.push([
        date,
        s.title,
        'Cardio',
        ownCardioName(c) ?? MACHINE_LABEL[c.machine],
        '',
        '',
        '',
        (c.run ?? c.wasRun)?.effort ?? '',
        round(c.durationSec / 60, 2),
        c.distance,
        c.distance != null ? (c.machine === 'rower' ? 'm' : 'mi') : '',
        c.inclinePct,
        c.speedMph,
        c.level,
        c.avgHeartRate,
        c.maxHeartRate,
        c.calories,
        c.floors,
        c.strokeRate,
        c.cadenceRpm,
        c.run ? RUN_TYPE_LABEL[c.run.kind] : '',
        c.run && pace !== null ? round(pace / 60, 2) : '',
        (c.run ?? c.wasRun)?.notes ?? '',
      ]);
    }
  }
  return toCsv(rows);
}

/** "2026-11-29 07:30" in the phone's time zone, which spreadsheets read as a date. */
function localStamp(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function exportFileName(ext: 'json' | 'csv', now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `valentior-${ext === 'json' ? 'backup' : 'workouts'}-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.${ext}`;
}

// ---------- Import ----------

export type ImportFormat = 'valere-backup' | 'valere-csv' | 'strong' | 'hevy' | 'spreadsheet';

export const FORMAT_LABEL: Record<ImportFormat, string> = {
  'valere-backup': 'Valentior backup',
  'valere-csv': 'Valentior spreadsheet',
  strong: 'Strong export',
  hevy: 'Hevy export',
  spreadsheet: 'Spreadsheet',
};

export type WeightUnit = 'lb' | 'kg';

export type ImportResult = {
  format: ImportFormat;
  sessions: WorkoutSession[];
  /** Only a Valere backup carries a plan. */
  plan: WeeklyPlan | null;
  /** The backup had a plan, but it could not be trusted and is left out. The workouts are still restored. */
  planSkipped: boolean;
  /** The running program in a Valere backup, checked. Null in every other file. */
  runner: RunnerProfile | null;
  /** Rows that couldn't be read (no date, no exercise...). */
  skippedRows: number;
  /** Warm-up sets left out so they don't skew records and weight suggestions. */
  skippedWarmups: number;
  /** True when the file says whether weights are in lb or kg, so the unit choice doesn't matter. */
  unitKnown: boolean;
};

export class ImportError extends Error {}

const KG_TO_LB = 2.20462;
const KM_TO_MI = 0.621371;

function round(n: number, places = 1): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function num(v: string | undefined): number | null {
  if (v === undefined) return null;
  const t = v.trim().replace(/\s/g, '');
  if (!t) return null;
  // "62,5" in European exports.
  const n = Number(/^-?\d+,\d+$/.test(t) ? t.replace(',', '.') : t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Reads the dates these apps write, as local time: "2026-11-29 07:30:00",
 * ISO with a zone, "29 Nov 2026, 07:30" (Hevy), "Nov 29, 2026 7:30 AM",
 * "11/29/2026" (US order unless the first number is over 12).
 */
export function parseDate(raw: string | undefined): Date | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const time = (rest: string) => {
    const m = rest.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?/i);
    if (!m) return [0, 0, 0] as const;
    let h = Number(m[1]);
    const ap = m[4]?.toLowerCase().replace(/\./g, '');
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return [h, Number(m[2]), Number(m[3] ?? 0)] as const;
  };
  const build = (y: number, mo: number, d: number, rest: string) => {
    if (y < 100) y += 2000;
    if (mo < 0 || mo > 11 || d < 1 || d > 31 || y < 1970 || y > 2200) return null;
    const [h, mi, se] = time(rest);
    const out = new Date(y, mo, d, h, mi, se);
    return Number.isNaN(out.getTime()) ? null : out;
  };
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/);
  if (m) return build(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4]);
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\.?\s+(\d{4}),?(.*)$/);
  if (m) return build(Number(m[3]), MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), Number(m[1]), m[4]);
  m = s.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4}),?(.*)$/);
  if (m) return build(Number(m[3]), MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), Number(m[2]), m[4]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(.*)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    // US order by default; day first when the first number can't be a month.
    const [mo, d] = a > 12 ? [b, a] : [a, b];
    return build(Number(m[3]), mo - 1, d, m[4]);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Strong and Hevy write durations like "1h 5m", "45m", "00:45:00" or seconds. */
function durationSec(raw: string | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  const hms = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (hms) {
    return hms[3] !== undefined
      ? Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3])
      : Number(hms[1]) * 60 + Number(hms[2]);
  }
  const parts = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(h|m|s)/gi)];
  if (parts.length) {
    return Math.round(
      parts.reduce((t, p) => t + Number(p[1]) * (p[2].toLowerCase() === 'h' ? 3600 : p[2].toLowerCase() === 'm' ? 60 : 1), 0),
    );
  }
  return num(s);
}

function effortFromRpe(rpe: number | null): Effort | null {
  if (rpe === null || rpe <= 0) return null;
  if (rpe >= 9) return 'hard';
  if (rpe <= 6) return 'easy';
  return 'right';
}

function effortFrom(raw: string | undefined): Effort | null {
  const t = raw?.trim().toLowerCase();
  if (!t) return null;
  if (t === 'easy' || t === 'right' || t === 'hard') return t;
  if (t.startsWith('just')) return 'right';
  return effortFromRpe(num(t));
}

const CARDIO_WORDS: [RegExp, CardioMachine][] = [
  [/treadmill/i, 'treadmill'],
  [/elliptical|cross ?trainer/i, 'elliptical'],
  [/rowing|rower|\berg\b|concept ?2|^row$/i, 'rower'],
  [/stair|stepper|step ?mill|climb/i, 'stairs'],
  [/bike|cycl|spin|peloton/i, 'bike'],
  [/\brun|jog|walk|hike|sprint/i, 'outdoor'],
  [/cardio|aerobic|swim|skierg|jump rope/i, 'other'],
];

/** A run or a jog by name, and not a walk. Used to mark runs in Strong and Hevy exports. */
function isRunName(name: string): boolean {
  return /\b(run|running|jog|jogging)\b/i.test(name) && !/walk/i.test(name);
}

/**
 * A Strong or Hevy cardio row: a run or jog, outside or on the treadmill
 * ("Running (Treadmill)", "Treadmill Run"), comes in as a run with no plan
 * behind it. A treadmill row that does not say it was a run is left alone.
 */
function importedCardio(exercise: string, entry: CardioEntry): CardioEntry {
  return isRunMachine(entry.machine) && isRunName(exercise) ? { ...entry, run: { kind: 'free', source: 'manual' } } : entry;
}

function machineFor(name: string): CardioMachine | null {
  for (const [re, m] of CARDIO_WORDS) if (re.test(name)) return m;
  return null;
}

function machineFromLabel(label: string): CardioMachine {
  const hit = (Object.entries(MACHINE_LABEL) as [CardioMachine, string][]).find(
    ([, l]) => l.toLowerCase() === label.trim().toLowerCase(),
  );
  return hit?.[0] ?? machineFor(label) ?? 'other';
}

/** A short, stable id from the workout's start and title, so importing the same file twice adds nothing new. */
export function importId(startedAt: string, title: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = `${startedAt}|${title.trim().toLowerCase()}`;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return `imp-${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

type Header = { names: string[]; find: (...keys: (string | RegExp)[]) => number };

function header(row: string[]): Header {
  const names = row.map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '));
  return {
    names,
    find: (...keys) => {
      for (const k of keys) {
        const i = names.findIndex((n) => (typeof k === 'string' ? n === k : k.test(n)));
        if (i !== -1) return i;
      }
      return -1;
    },
  };
}

export function detectFormat(text: string): ImportFormat {
  const t = text.replace(/^﻿/, '').trimStart();
  if (t.startsWith('{')) return 'valere-backup';
  const first = parseCsv(t.split(/\r?\n/)[0] ?? '')[0] ?? [];
  const h = header(first);
  if (h.find('exercise_title') !== -1 && h.find('start_time') !== -1) return 'hevy';
  if (h.find('exercise name') !== -1 && h.find('set order') !== -1) return 'strong';
  if (h.find('weight (lb)') !== -1 && h.find('type') !== -1 && h.find('workout') !== -1) return 'valere-csv';
  return 'spreadsheet';
}

/** Collects rows into workouts. Rows with the same start and title are one workout. */
class Builder {
  private byKey = new Map<string, WorkoutSession>();
  skippedRows = 0;
  skippedWarmups = 0;

  constructor(private userId: string) {}

  private session(start: Date, title: string, end: Date | null): WorkoutSession {
    const startedAt = start.toISOString();
    const name = title.trim() || 'Imported workout';
    const key = `${startedAt}|${name.toLowerCase()}`;
    let s = this.byKey.get(key);
    if (!s) {
      s = {
        id: importId(startedAt, name),
        userId: this.userId,
        loggedBy: this.userId,
        planDayId: null,
        title: name.slice(0, 80),
        startedAt,
        finishedAt: (end && end > start ? end : start).toISOString(),
        sets: [],
        cardio: [],
      };
      this.byKey.set(key, s);
    }
    return s;
  }

  addSet(start: Date, title: string, end: Date | null, exercise: string, set: Omit<LoggedSet, 'exercise' | 'setIndex'>) {
    const s = this.session(start, title, end);
    const name = exercise.trim().slice(0, 80);
    const setIndex = s.sets.filter((x) => x.exercise === name).length;
    s.sets.push({ exercise: name, setIndex, ...set });
  }

  addCardio(start: Date, title: string, end: Date | null, entry: CardioEntry) {
    this.session(start, title, end).cardio!.push(cleanEntry(entry));
  }

  done(): WorkoutSession[] {
    return [...this.byKey.values()]
      .filter((s) => s.sets.length || s.cardio?.length)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }
}

function toLb(w: number | null, unit: WeightUnit): number | null {
  if (w === null || w <= 0) return null;
  return unit === 'kg' ? Math.round(w * KG_TO_LB * 2) / 2 : round(w, 2);
}

/** Miles, or meters on a rower. */
function cardioDistance(machine: CardioMachine, value: number | null, unit: 'mi' | 'km' | 'm'): number | null {
  if (value === null || value <= 0) return null;
  const miles = unit === 'mi' ? value : unit === 'km' ? value * KM_TO_MI : value / 1609.344;
  if (machine === 'rower') return Math.round(unit === 'm' ? value : unit === 'km' ? value * 1000 : value * 1609.344);
  return round(miles, 2);
}

/** Strong: "Date","Workout Name","Duration","Exercise Name","Set Order","Weight","Reps","Distance","Seconds",... */
function readStrong(rows: string[][], unit: WeightUnit, userId: string, b = new Builder(userId)) {
  const h = header(rows[0]);
  const col = {
    date: h.find('date'),
    title: h.find('workout name'),
    duration: h.find('duration', 'workout duration'),
    exercise: h.find('exercise name'),
    order: h.find('set order'),
    weight: h.find('weight', /^weight/),
    unit: h.find('weight unit'),
    reps: h.find('reps'),
    distance: h.find('distance', /^distance/),
    distUnit: h.find('distance unit'),
    seconds: h.find('seconds'),
    rpe: h.find('rpe'),
  };
  // Newer Strong exports say the unit per row; older ones use the app's setting.
  const unitKnown = col.unit !== -1 || /kg|lb/.test(h.names[col.weight] ?? '');
  const headerUnit: WeightUnit | null = /kg/.test(h.names[col.weight] ?? '') ? 'kg' : /lb/.test(h.names[col.weight] ?? '') ? 'lb' : null;
  for (const r of rows.slice(1)) {
    const start = parseDate(r[col.date]);
    const exercise = r[col.exercise]?.trim();
    if (!start || !exercise) {
      b.skippedRows++;
      continue;
    }
    const order = r[col.order]?.trim().toLowerCase() ?? '';
    // Strong writes "Rest Timer" and "Note" rows; W is a warm-up set.
    if (order === 'rest timer' || order === 'note') continue;
    if (order === 'w') {
      b.skippedWarmups++;
      continue;
    }
    const dur = durationSec(r[col.duration]);
    const end = dur ? new Date(start.getTime() + dur * 1000) : null;
    const title = r[col.title] ?? '';
    const rowUnit: WeightUnit = (r[col.unit]?.trim().toLowerCase() as WeightUnit) || headerUnit || unit;
    const reps = num(r[col.reps]);
    const secs = num(r[col.seconds]);
    const dist = num(r[col.distance]);
    const machine = machineFor(exercise);
    if (machine && !reps && (secs || dist)) {
      const du = (r[col.distUnit]?.trim().toLowerCase() || (unit === 'kg' ? 'km' : 'mi')) as 'mi' | 'km' | 'm';
      b.addCardio(
        start,
        title,
        end,
        importedCardio(exercise, {
          machine,
          durationSec: Math.round(secs ?? 0),
          distance: cardioDistance(machine, dist, du === 'm' || du === 'km' ? du : 'mi'),
        }),
      );
      continue;
    }
    const repCount = reps ?? secs;
    if (!repCount || repCount <= 0) {
      b.skippedRows++;
      continue;
    }
    b.addSet(start, title, end, exercise, {
      weightLb: toLb(num(r[col.weight]), rowUnit === 'kg' ? 'kg' : 'lb'),
      reps: Math.round(repCount),
      effort: effortFromRpe(num(r[col.rpe])),
    });
  }
  return { b, unitKnown };
}

/** Hevy: "title","start_time","end_time",...,"exercise_title",...,"set_type","weight_lbs|weight_kg","reps","distance_*","duration_seconds","rpe" */
function readHevy(rows: string[][], unit: WeightUnit, userId: string) {
  const b = new Builder(userId);
  const h = header(rows[0]);
  const weightCol = h.find('weight_lbs', 'weight_kg', 'weight');
  const weightUnit: WeightUnit | null = h.names[weightCol] === 'weight_kg' ? 'kg' : h.names[weightCol] === 'weight_lbs' ? 'lb' : null;
  const distCol = h.find('distance_miles', 'distance_km', 'distance_meters', 'distance');
  const distName = h.names[distCol] ?? '';
  const distUnit: 'mi' | 'km' | 'm' = distName.endsWith('km') ? 'km' : distName.endsWith('meters') ? 'm' : distName.endsWith('miles') ? 'mi' : unit === 'kg' ? 'km' : 'mi';
  const col = {
    title: h.find('title'),
    start: h.find('start_time'),
    end: h.find('end_time'),
    exercise: h.find('exercise_title'),
    type: h.find('set_type'),
    reps: h.find('reps'),
    seconds: h.find('duration_seconds'),
    rpe: h.find('rpe'),
  };
  for (const r of rows.slice(1)) {
    const start = parseDate(r[col.start]);
    const exercise = r[col.exercise]?.trim();
    if (!start || !exercise) {
      b.skippedRows++;
      continue;
    }
    if (r[col.type]?.trim().toLowerCase() === 'warmup') {
      b.skippedWarmups++;
      continue;
    }
    const end = parseDate(r[col.end]);
    const title = r[col.title] ?? '';
    const reps = num(r[col.reps]);
    const secs = num(r[col.seconds]);
    const dist = num(r[distCol]);
    const machine = machineFor(exercise);
    if (machine && !reps && (secs || dist)) {
      b.addCardio(
        start,
        title,
        end,
        importedCardio(exercise, {
          machine,
          durationSec: Math.round(secs ?? 0),
          distance: cardioDistance(machine, dist, distUnit),
        }),
      );
      continue;
    }
    const repCount = reps ?? secs;
    if (!repCount || repCount <= 0) {
      b.skippedRows++;
      continue;
    }
    b.addSet(start, title, end, exercise, {
      weightLb: toLb(num(r[weightCol]), weightUnit ?? unit),
      reps: Math.round(repCount),
      effort: effortFromRpe(num(r[col.rpe])),
    });
  }
  return { b, unitKnown: weightUnit !== null };
}

/** Valere's own CSV, and any spreadsheet with a date, an exercise, and reps or minutes. */
function readSpreadsheet(rows: string[][], unit: WeightUnit, userId: string) {
  const b = new Builder(userId);
  const h = header(rows[0]);
  const col = {
    date: h.find('date', 'start_time', 'start', 'day', /date|time/),
    title: h.find('workout', 'workout name', 'title', 'session', 'routine', /workout/),
    type: h.find('type'),
    exercise: h.find('exercise', 'exercise name', 'exercise_title', 'movement', 'lift', 'name', /exercise/),
    weight: h.find('weight (lb)', 'weight (lbs)', 'weight (kg)', 'weight', 'load', 'lbs', 'lb', 'kg', /weight/),
    reps: h.find('reps', 'rep', 'repetitions', /reps/),
    sets: h.find('sets'),
    effort: h.find('effort', 'rpe'),
    minutes: h.find('minutes', 'duration (min)', 'time (min)', /minutes/),
    duration: h.find('duration', 'time', 'seconds'),
    distance: h.find('distance', /^distance/),
    distUnit: h.find('distance unit'),
    incline: h.find('incline (%)', 'incline'),
    speed: h.find('speed (mph)', 'speed'),
    level: h.find('level', 'resistance'),
    avgHr: h.find('avg heart rate', 'heart rate', 'avg hr', 'hr'),
    maxHr: h.find('max heart rate', 'max hr'),
    calories: h.find('calories', 'cal', 'kcal'),
    floors: h.find('floors'),
    stroke: h.find('stroke rate', 'spm'),
    cadence: h.find('cadence (rpm)', 'cadence', 'rpm'),
    // Pace is not read: it is worked out from time and distance.
    runType: h.find('run type'),
    notes: h.find('notes'),
  };
  if (col.date === -1 || col.exercise === -1) {
    throw new ImportError(
      'Val couldn’t find a date and an exercise column in that file. The first row should name the columns, like Date, Exercise, Weight, Reps.',
    );
  }
  const weightName = h.names[col.weight] ?? '';
  const headerUnit: WeightUnit | null = /kg/.test(weightName) ? 'kg' : /lb/.test(weightName) ? 'lb' : null;
  const distName = h.names[col.distance] ?? '';
  for (const r of rows.slice(1)) {
    const start = parseDate(r[col.date]);
    const exercise = r[col.exercise]?.trim();
    if (!start || !exercise) {
      b.skippedRows++;
      continue;
    }
    const title = (col.title !== -1 ? r[col.title] : '') || 'Imported workout';
    const reps = num(r[col.reps]);
    const minutes = num(r[col.minutes]);
    const secs = minutes !== null ? minutes * 60 : durationSec(r[col.duration]);
    const isCardio =
      r[col.type]?.trim().toLowerCase() === 'cardio' || (!reps && (secs || num(r[col.distance])) && machineFor(exercise) !== null);
    if (isCardio) {
      const machine = r[col.type]?.trim().toLowerCase() === 'cardio' ? machineFromLabel(exercise) : machineFor(exercise)!;
      const du = (r[col.distUnit]?.trim().toLowerCase() ||
        (/km/.test(distName) ? 'km' : /\bm\b|meters/.test(distName) ? 'm' : machine === 'rower' && col.distUnit !== -1 ? 'm' : unit === 'kg' ? 'km' : 'mi')) as string;
      const int = (i: number) => {
        const v = num(r[i]);
        return v === null ? null : Math.round(v);
      };
      const runKind = runKindFrom(r[col.runType]);
      b.addCardio(start, title, null, {
        machine,
        durationSec: Math.round(secs ?? 0),
        distance: cardioDistance(machine, num(r[col.distance]), du === 'km' || du === 'm' ? du : 'mi'),
        inclinePct: num(r[col.incline]),
        speedMph: num(r[col.speed]),
        level: num(r[col.level]),
        avgHeartRate: int(col.avgHr),
        maxHeartRate: int(col.maxHr),
        calories: int(col.calories),
        floors: int(col.floors),
        strokeRate: int(col.stroke),
        cadenceRpm: int(col.cadence),
        // A spreadsheet can't say how a run was tracked, so it comes back as typed in by hand.
        run: runKind ? { kind: runKind, source: 'manual', effort: effortFrom(r[col.effort]), notes: r[col.notes] } : null,
      });
      continue;
    }
    if (!reps || reps <= 0) {
      b.skippedRows++;
      continue;
    }
    // "3 sets of 10" on one row becomes three sets.
    const count = Math.min(20, Math.max(1, Math.round(num(r[col.sets]) ?? 1)));
    for (let i = 0; i < count; i++) {
      b.addSet(start, title, null, exercise, {
        weightLb: toLb(num(r[col.weight]), headerUnit ?? unit),
        reps: Math.round(reps),
        effort: effortFrom(r[col.effort]),
      });
    }
  }
  return { b, unitKnown: headerUnit !== null };
}

function readBackup(text: string, userId: string, now: Date): ImportResult {
  let data: Partial<Backup>;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new ImportError('That file isn’t a Valentior backup Val can read.');
  }
  if (data.kind !== BACKUP_KIND || !Array.isArray(data.sessions)) {
    throw new ImportError('That file isn’t a Valentior backup. Export one from Valentior, or pick a CSV file.');
  }
  let skipped = 0;
  const sessions: WorkoutSession[] = [];
  for (const s of data.sessions) {
    if (!s || typeof s.startedAt !== 'string' || Number.isNaN(new Date(s.startedAt).getTime()) || !Array.isArray(s.sets)) {
      skipped++;
      continue;
    }
    // Cardio is a list or it is missing. Anything else means the file is not one Valere wrote.
    if (s.cardio != null && !Array.isArray(s.cardio)) throw new ImportError('That file isn’t a Valentior backup Val can read.');
    sessions.push({
      id: typeof s.id === 'string' && /^[\w-]{1,64}$/.test(s.id) ? s.id : importId(s.startedAt, s.title ?? ''),
      userId,
      // Restored workouts are yours now, whoever logged them first.
      loggedBy: userId,
      planDayId: s.planDayId ?? null,
      title: String(s.title ?? 'Workout').slice(0, 80),
      startedAt: s.startedAt,
      finishedAt: s.finishedAt ?? s.startedAt,
      sets: s.sets
        .filter((x) => x && typeof x.exercise === 'string' && typeof x.reps === 'number')
        .map((x) => ({
          exercise: x.exercise,
          setIndex: Number(x.setIndex) || 0,
          weightLb: typeof x.weightLb === 'number' ? x.weightLb : null,
          reps: x.reps,
          effort: x.effort ?? null,
        })),
      cardio: (s.cardio ?? []).filter((c) => c && typeof c.durationSec === 'number').map(cleanEntry),
      // Left out when missing, as in older backups.
      ...(s.feel === 'good' || s.feel === 'ok' || s.feel === 'bad' ? { feel: s.feel } : {}),
      ...(s.short === true ? { short: true } : {}),
      ...(s.extra === true ? { extra: true } : {}),
    });
  }
  const plan = data.plan == null ? null : cleanBackupPlan(data.plan);
  const runner = cleanRunnerProfile(data.profile?.answers?.runner, now);
  return { format: 'valere-backup', sessions, plan, planSkipped: data.plan != null && !plan, runner, skippedRows: skipped, skippedWarmups: 0, unitKnown: true };
}

// The most a restored plan may hold. Wide enough for every plan Valere or the
// coach makes, so a real backup comes back exactly as it was.
const PLAN_MAX_RATIONALE = 4000;
const PLAN_MAX_TITLE = 120;
export const PLAN_MAX_EXERCISES = 30;
const PLAN_MAX_NAME = 120;
const PLAN_MAX_CUE = 500;
const PLAN_MAX_SETS = 50;
/** Reps, or seconds for a timed hold. */
const PLAN_MAX_REPS = 3600;
const PLAN_MAX_WEIGHT_LB = 2000;

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const inRange = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max;

/** One exercise rebuilt from the fields a plan has, or null when it is not one `isValidPlan` would take. */
function cleanBackupExercise(raw: unknown): PlanExercise | null {
  if (!isObject(raw)) return null;
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > PLAN_MAX_NAME) return null;
  if (!inRange(raw.sets, PLAN_MAX_SETS) || !inRange(raw.reps, PLAN_MAX_REPS)) return null;
  const weight = raw.startWeightLb;
  const out: PlanExercise = {
    name: raw.name,
    sets: raw.sets,
    reps: raw.reps,
    startWeightLb: typeof weight === 'number' && Number.isFinite(weight) && weight >= 0 && weight <= PLAN_MAX_WEIGHT_LB ? weight : null,
    cue: typeof raw.cue === 'string' ? raw.cue.slice(0, PLAN_MAX_CUE) : '',
  };
  if (typeof raw.timed === 'boolean') out.timed = raw.timed;
  if (raw.own === true) out.own = true;
  return out;
}

/**
 * The plan from a backup file, rebuilt field by field, or null when it can't
 * be trusted. Nothing rides along that Valere does not know:
 *  - at most seven days, one per weekday (the first one for a weekday wins);
 *  - exercises rebuilt from their named fields, with the same rules a plan
 *    from the coach has to pass (`isValidPlan`), and bounded text and numbers;
 *  - cardio and planned runs checked the same way as a plan from the coach
 *    (`cleanPlanCardio`);
 *  - a day with nothing left on it is dropped.
 * What is left must pass `isValidPlan`, or there is no plan to restore.
 */
export function cleanBackupPlan(raw: unknown): WeeklyPlan | null {
  if (!isObject(raw) || !Array.isArray(raw.days)) return null;
  if (typeof raw.weekStart !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.weekStart) || Number.isNaN(new Date(`${raw.weekStart}T12:00:00`).getTime())) return null;
  if (typeof raw.rationale !== 'string') return null;
  const days: PlanDay[] = [];
  const taken = new Set<number>();
  for (const d of raw.days) {
    if (days.length >= 7) break;
    if (!isObject(d)) continue;
    const dayOfWeek = d.dayOfWeek;
    if (typeof dayOfWeek !== 'number' || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 || taken.has(dayOfWeek)) continue;
    if (typeof d.title !== 'string') continue;
    const exercises: PlanExercise[] = [];
    for (const e of Array.isArray(d.exercises) ? d.exercises : []) {
      const exercise = cleanBackupExercise(e);
      if (exercise) exercises.push(exercise);
      if (exercises.length >= PLAN_MAX_EXERCISES) break;
    }
    const cardio = cleanPlanCardio(d.cardio);
    // Nothing left to do on this day.
    if (!exercises.length && !cardio.length) continue;
    taken.add(dayOfWeek);
    const day: PlanDay = {
      id: typeof d.id === 'string' && /^[\w-]{1,64}$/.test(d.id) ? d.id : `day-${dayOfWeek}`,
      dayOfWeek,
      title: d.title.slice(0, PLAN_MAX_TITLE),
      exercises,
    };
    // Older plans have no cardio key at all, and stay that way.
    if (Array.isArray(d.cardio)) day.cardio = cardio;
    days.push(day);
  }
  // When the workouts were first on the calendar. Older backups don't say, and a time that can't be read is left out.
  const started = typeof raw.startedOn === 'string' && raw.startedOn.length <= 40 ? new Date(raw.startedOn) : null;
  const plan: WeeklyPlan = {
    weekStart: raw.weekStart,
    ...(started && !Number.isNaN(started.getTime()) ? { startedOn: started.toISOString() } : {}),
    rationale: raw.rationale.slice(0, PLAN_MAX_RATIONALE),
    days,
    source: raw.source === 'ai' ? 'ai' : 'rules',
    ...(raw.own === true ? { own: true } : {}),
  };
  return isValidPlan(plan) ? plan : null;
}

/**
 * The answers to save so a backup's running program comes back, or null when
 * nothing should change: the backup has none, there is no profile to put it
 * on, or the person already has a running program (theirs always wins).
 * `restoreRunner` in runner-setup saves them and puts the runs on the plan.
 */
export function withRestoredRunner(
  current: OnboardingAnswers | null | undefined,
  runner: RunnerProfile | null | undefined,
  now: Date = new Date(),
): OnboardingAnswers | null {
  if (!current || !runner || current.runner) return null;
  // The program position is checked against the program for the person restoring it, not trusted from the file.
  return { ...current, runner: restoredRunnerProfile(runner, current, now) };
}

/** Reads any supported file into workouts for this person. Throws ImportError with a plain message. */
export function parseImport(text: string, opts: { userId: string; unit: WeightUnit; now?: Date }): ImportResult {
  if (!text.trim()) throw new ImportError('That file is empty.');
  const format = detectFormat(text);
  if (format === 'valere-backup') return readBackup(text, opts.userId, opts.now ?? new Date());
  const parsed = parseCsv(text);
  // Valere's own export guards text cells against running as formulas; take the guard back off.
  // Other apps' files are left alone, since a leading quote there is part of what was typed.
  const rows = format === 'valere-csv' ? parsed.map((r, i) => (i === 0 ? r : r.map(unguardCsvText))) : parsed;
  if (rows.length < 2) throw new ImportError('That file has no workouts in it. The first row should name the columns.');
  const { b, unitKnown } =
    format === 'strong'
      ? readStrong(rows, opts.unit, opts.userId)
      : format === 'hevy'
        ? readHevy(rows, opts.unit, opts.userId)
        : readSpreadsheet(rows, opts.unit, opts.userId);
  const sessions = b.done();
  if (!sessions.length) {
    throw new ImportError('Val read that file but found no sets or cardio with a date. Check it has Date, Exercise and Reps columns.');
  }
  return {
    format,
    sessions,
    plan: null,
    planSkipped: false,
    runner: null,
    skippedRows: b.skippedRows,
    skippedWarmups: b.skippedWarmups,
    unitKnown: format === 'valere-csv' || unitKnown,
  };
}

export type ImportSummary = {
  workouts: number;
  sets: number;
  cardio: number;
  /** Already in your history (same workout imported before). */
  duplicates: number;
  first: string | null;
  last: string | null;
};

/** What a confirmed import would add, leaving out workouts already in the history. */
export function newSessions(result: ImportResult, existing: WorkoutSession[]): { fresh: WorkoutSession[]; summary: ImportSummary } {
  const ids = new Set(existing.map((s) => s.id));
  const keys = new Set(existing.map((s) => `${s.startedAt}|${s.title.trim().toLowerCase()}`));
  const fresh = result.sessions.filter((s) => !ids.has(s.id) && !keys.has(`${s.startedAt}|${s.title.trim().toLowerCase()}`));
  return {
    fresh,
    summary: {
      workouts: fresh.length,
      sets: fresh.reduce((t, s) => t + s.sets.length, 0),
      cardio: fresh.reduce((t, s) => t + (s.cardio?.length ?? 0), 0),
      duplicates: result.sessions.length - fresh.length,
      first: fresh[0]?.startedAt ?? null,
      last: fresh[fresh.length - 1]?.startedAt ?? null,
    },
  };
}
