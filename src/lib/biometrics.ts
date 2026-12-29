/**
 * Body and health measurements: weight, body fat, resting heart rate, blood
 * pressure, tape measurements and anything else the person wants to track.
 *
 * Privacy: health data is the person's alone. It is stored under their account
 * (users/{uid}/biometrics, readable and writable only by them, see
 * firestore.rules), shared only with groups they turn health sharing on for, never used for ads or
 * sold, and deleted with their account. Storage lives in biometrics-store.ts;
 * this file is the pure logic, so it can be tested.
 */

export type MetricGroup = 'body' | 'heart' | 'tape' | 'other';

export type MetricDef = {
  key: string;
  label: string;
  unit: string;
  group: MetricGroup;
  /** Valid range of the value (and of the second value, for blood pressure). */
  min: number;
  max: number;
  /** Decimal places kept. */
  decimals: number;
  /** Blood pressure has two numbers: systolic over diastolic. */
  pair?: { label: string; min: number; max: number };
  /** Whether going down is the good direction (weight, waist), for trend wording. */
  lowerIsBetter?: boolean;
  hint?: string;
  custom?: boolean;
};

export const METRICS: MetricDef[] = [
  { key: 'weight', label: 'Body weight', unit: 'lb', group: 'body', min: 40, max: 800, decimals: 1, hint: 'Same time of day, ideally in the morning.' },
  { key: 'bodyFat', label: 'Body fat', unit: '%', group: 'body', min: 2, max: 75, decimals: 1, hint: 'From a smart scale, calipers or a scan.' },
  { key: 'muscleMass', label: 'Muscle mass', unit: 'lb', group: 'body', min: 10, max: 400, decimals: 1 },
  { key: 'water', label: 'Body water', unit: '%', group: 'body', min: 20, max: 85, decimals: 1, hint: 'From a smart scale.' },
  { key: 'boneMass', label: 'Bone mass', unit: 'lb', group: 'body', min: 0.5, max: 25, decimals: 1, hint: 'From a smart scale.' },
  { key: 'restingHr', label: 'Resting heart rate', unit: 'bpm', group: 'heart', min: 25, max: 200, decimals: 0, lowerIsBetter: true, hint: 'Take it right after you wake up.' },
  {
    key: 'bloodPressure',
    label: 'Blood pressure',
    unit: 'mmHg',
    group: 'heart',
    min: 60,
    max: 260,
    decimals: 0,
    pair: { label: 'Diastolic', min: 30, max: 160 },
    lowerIsBetter: true,
    hint: 'Top number (systolic) over bottom number (diastolic).',
  },
  { key: 'hrv', label: 'Heart rate variability', unit: 'ms', group: 'heart', min: 5, max: 300, decimals: 0, hint: 'From a watch or chest strap.' },
  { key: 'spo2', label: 'Blood oxygen', unit: '%', group: 'heart', min: 70, max: 100, decimals: 0 },
  { key: 'vo2max', label: 'VO₂ max', unit: 'ml/kg/min', group: 'heart', min: 10, max: 95, decimals: 1 },
  { key: 'waist', label: 'Waist', unit: 'in', group: 'tape', min: 15, max: 90, decimals: 1, lowerIsBetter: true, hint: 'At your belly button, relaxed.' },
  { key: 'chest', label: 'Chest', unit: 'in', group: 'tape', min: 20, max: 80, decimals: 1 },
  { key: 'hips', label: 'Hips', unit: 'in', group: 'tape', min: 20, max: 90, decimals: 1 },
  { key: 'arm', label: 'Arm (flexed)', unit: 'in', group: 'tape', min: 6, max: 30, decimals: 1 },
  { key: 'thigh', label: 'Thigh', unit: 'in', group: 'tape', min: 10, max: 45, decimals: 1 },
  { key: 'neck', label: 'Neck', unit: 'in', group: 'tape', min: 8, max: 30, decimals: 1 },
  { key: 'glucose', label: 'Blood sugar', unit: 'mg/dL', group: 'other', min: 20, max: 600, decimals: 0 },
];

export const GROUP_LABELS: Record<MetricGroup, string> = {
  body: 'Body',
  heart: 'Heart',
  tape: 'Measurements',
  other: 'Other',
};

export type BioEntry = {
  id: string;
  metric: string;
  value: number;
  /** Diastolic, for blood pressure. */
  value2?: number;
  /** When it was measured (ISO). */
  at: string;
  note?: string;
  /** Name and unit of one of the person's own metrics, kept on each reading. */
  label?: string;
  unit?: string;
};

export type CustomMetric = { key: string; label: string; unit: string };

export type BioData = { v: 1; entries: BioEntry[]; custom: CustomMetric[] };

/** Turns whatever is stored into clean data, dropping anything malformed. */
export function parseBioData(raw: unknown): BioData {
  if (!raw || typeof raw !== 'object') return { v: 1, entries: [], custom: [] };
  const r = raw as Partial<BioData>;
  const custom = (Array.isArray(r.custom) ? r.custom : []).filter(
    (c): c is CustomMetric =>
      !!c && typeof c.key === 'string' && c.key.startsWith('custom:') && typeof c.label === 'string' && typeof c.unit === 'string',
  );
  const entries = (Array.isArray(r.entries) ? r.entries : []).filter(
    (e): e is BioEntry =>
      !!e &&
      typeof e.id === 'string' &&
      typeof e.metric === 'string' &&
      typeof e.value === 'number' &&
      Number.isFinite(e.value) &&
      typeof e.at === 'string' &&
      Number.isFinite(Date.parse(e.at)),
  );
  // The person's own metrics are known from their readings too.
  for (const e of entries) {
    if (e.metric.startsWith('custom:') && typeof e.label === 'string' && !custom.some((c) => c.key === e.metric)) {
      custom.push({ key: e.metric, label: e.label, unit: typeof e.unit === 'string' ? e.unit : '' });
    }
  }
  return { v: 1, entries, custom };
}

/** All metrics the person can log: the built-in ones, then their own. */
export function allMetrics(data: BioData): MetricDef[] {
  return [
    ...METRICS,
    ...data.custom.map<MetricDef>((c) => ({
      key: c.key,
      label: c.label,
      unit: c.unit,
      group: 'other',
      min: -1e6,
      max: 1e6,
      decimals: 2,
      custom: true,
    })),
  ];
}

export function metricDef(data: BioData, key: string): MetricDef | undefined {
  return allMetrics(data).find((m) => m.key === key);
}

function round(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function num(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Reads what was typed for a metric. Returns a readable error when it doesn't make sense. */
export function parseReading(
  def: MetricDef,
  text: string,
  text2 = '',
): { value: number; value2?: number } | { error: string } {
  const v = num(text);
  if (v === null) return { error: def.pair ? 'Enter the top number (systolic).' : `Enter your ${def.label.toLowerCase()}.` };
  if (v < def.min || v > def.max) return { error: `${def.label} should be between ${def.min} and ${def.max} ${def.unit}.` };
  if (!def.pair) return { value: round(v, def.decimals) };
  const v2 = num(text2);
  if (v2 === null) return { error: `Enter the bottom number (${def.pair.label.toLowerCase()}) too.` };
  if (v2 < def.pair.min || v2 > def.pair.max) return { error: `${def.pair.label} should be between ${def.pair.min} and ${def.pair.max}.` };
  if (v2 >= v) return { error: 'The top number should be higher than the bottom number.' };
  return { value: round(v, def.decimals), value2: round(v2, def.decimals) };
}

export function newEntryId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function addEntry(data: BioData, entry: BioEntry): BioData {
  return { ...data, entries: [...data.entries.filter((e) => e.id !== entry.id), entry] };
}

export function removeEntry(data: BioData, id: string): BioData {
  return { ...data, entries: data.entries.filter((e) => e.id !== id) };
}

/** Adds the person's own metric ("Grip strength", "lb"). Returns the error text instead when it can't. */
export function addCustomMetric(
  data: BioData,
  label: string,
  unit: string,
): { data: BioData; metric: CustomMetric } | { error: string } {
  const name = label.trim().slice(0, 40);
  if (!name) return { error: 'Give it a name, like “Grip strength”.' };
  const lower = name.toLowerCase();
  if (allMetrics(data).some((m) => m.label.toLowerCase() === lower)) return { error: `You already track ${name}.` };
  if (data.custom.length >= MAX_CUSTOM) return { error: `You can track up to ${MAX_CUSTOM} of your own.` };
  const slug = lower.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'metric';
  let key = `custom:${slug}`;
  for (let i = 2; data.custom.some((c) => c.key === key); i++) key = `custom:${slug}-${i}`;
  const metric = { key, label: name, unit: unit.trim().slice(0, 16) };
  return { data: { ...data, custom: [...data.custom, metric] }, metric };
}

export const MAX_CUSTOM = 30;

/** Removes one of the person's own metrics and its readings. */
export function removeCustomMetric(data: BioData, key: string): BioData {
  return { v: 1, custom: data.custom.filter((c) => c.key !== key), entries: data.entries.filter((e) => e.metric !== key) };
}

/** Readings for one metric, newest first. */
export function entriesFor(data: BioData, key: string): BioEntry[] {
  return data.entries.filter((e) => e.metric === key).sort((a, b) => b.at.localeCompare(a.at));
}

export function formatReading(def: MetricDef, e: Pick<BioEntry, 'value' | 'value2'>): string {
  const v = def.pair && e.value2 !== undefined ? `${e.value}/${e.value2}` : String(e.value);
  return def.unit === '%' ? `${v}%` : def.unit ? `${v} ${def.unit}` : v;
}

export type Trend = { change: number; change2?: number; sinceDays: number; word: 'up' | 'down' | 'steady' };

/**
 * How the latest reading (entries newest first) compares with the earlier one
 * closest to `days` before it. Null with fewer than two readings.
 */
export function trendFor(entries: BioEntry[], def: MetricDef, days = 30): Trend | null {
  if (entries.length < 2) return null;
  const [latest, ...rest] = entries;
  const latestMs = Date.parse(latest.at);
  const older = rest.filter((e) => Date.parse(e.at) < latestMs);
  if (!older.length) return null;
  const target = latestMs - days * 86400000;
  const base = older.reduce((best, e) =>
    Math.abs(Date.parse(e.at) - target) < Math.abs(Date.parse(best.at) - target) ? e : best,
  );
  const change = round(latest.value - base.value, def.decimals);
  const change2 =
    def.pair && latest.value2 !== undefined && base.value2 !== undefined
      ? round(latest.value2 - base.value2, def.decimals)
      : undefined;
  const sinceDays = Math.max(1, Math.round((latestMs - Date.parse(base.at)) / 86400000));
  const moved = change !== 0 || (change2 !== undefined && change2 !== 0);
  const word = !moved ? 'steady' : change > 0 ? 'up' : change < 0 ? 'down' : (change2 ?? 0) > 0 ? 'up' : 'down';
  return { change, change2, sinceDays, word };
}

export function trendLabel(def: MetricDef, t: Trend): string {
  const since = t.sinceDays === 1 ? 'in 1 day' : `in ${t.sinceDays} days`;
  if (t.word === 'steady') return `Steady ${since}`;
  const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
  const amount = t.change2 !== undefined ? `${sign(t.change)}/${sign(t.change2)}` : sign(t.change);
  const unit = def.unit === '%' ? ' pts' : def.unit ? ` ${def.unit}` : '';
  return `${amount}${unit} ${since}`;
}

/** Whether the trend is in the direction the person probably wants, when there is one. */
export function trendIsGood(def: MetricDef, t: Trend): boolean | null {
  if (t.word === 'steady' || def.lowerIsBetter === undefined) return null;
  return def.lowerIsBetter ? t.word === 'down' : t.word === 'up';
}

/** The last `count` readings, oldest first, for a chart. */
export function chartSeries(entries: BioEntry[], count = 10): BioEntry[] {
  return entries.slice(0, count).reverse();
}

/** "2026-11-29" for a day in local time, for the date field. */
export function localDateKey(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * When a reading was taken: now for today, or noon local time on an earlier
 * day the person typed. Null for a date that isn't real or is in the future.
 */
export function readingTime(dateKey: string, now = new Date()): string | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateKey.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(y, mo - 1, d, 12, 0, 0);
  if (at.getFullYear() !== y || at.getMonth() !== mo - 1 || at.getDate() !== d) return null;
  if (localDateKey(at) === localDateKey(now)) return now.toISOString();
  if (at.getTime() > now.getTime()) return null;
  return at.toISOString();
}
