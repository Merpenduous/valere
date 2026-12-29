// A weigh-in on a smart scale: one weight and, for adults, the body numbers
// that came with it. Each number is kept as an ordinary reading (biometrics.ts),
// so it shows in the same history and trends as one typed by hand, and is as
// private. This file is the pure part: turning weigh-ins into readings, spotting
// ones already saved, and reading them from a spreadsheet.
import { type BioData, type BioEntry, entriesFor, METRICS } from './biometrics';
import { parseCsv, parseDate } from './data-transfer';

export type WeighIn = {
  /** When it was taken (ISO). */
  at: string;
  weightLb: number;
  bodyFatPct?: number;
  waterPct?: number;
  muscleLb?: number;
  boneLb?: number;
};

export const LB_PER_KG = 2.2046226;

/** Which reading each number of a weigh-in is kept as. */
const KEPT_AS = [
  ['weightLb', 'weight'],
  ['bodyFatPct', 'bodyFat'],
  ['waterPct', 'water'],
  ['muscleLb', 'muscleMass'],
  ['boneLb', 'boneMass'],
] as const;

const ID = /^(scale_[0-9a-z]+)_[A-Za-z]+$/;

/**
 * The readings one weigh-in is kept as. A number outside what its metric allows
 * is left out, and without a sensible weight there is nothing to keep. The ids
 * come from the time, so saving the same weigh-in twice never makes two.
 */
export function weighInEntries(w: WeighIn): BioEntry[] {
  const stem = `scale_${Math.floor(Date.parse(w.at) / 1000).toString(36)}`;
  const out: BioEntry[] = [];
  for (const [field, metric] of KEPT_AS) {
    const def = METRICS.find((m) => m.key === metric)!;
    const raw = w[field];
    if (raw === undefined || !Number.isFinite(raw) || raw < def.min || raw > def.max) {
      if (field === 'weightLb') return [];
      continue;
    }
    out.push({ id: `${stem}_${metric}`, metric, value: Math.round(raw * 10) / 10, at: w.at });
  }
  return out;
}

/** Every reading that came from the same weigh-in as this one, itself included. Just itself when it was typed by hand. */
export function sameWeighIn(entries: BioEntry[], entry: BioEntry): BioEntry[] {
  const stem = ID.exec(entry.id)?.[1];
  return stem ? entries.filter((e) => ID.exec(e.id)?.[1] === stem) : [entry];
}

const FIVE_MINUTES = 5 * 60 * 1000;

function alreadyThere(existing: BioEntry[], e: BioEntry): boolean {
  const at = Date.parse(e.at);
  return existing.some((x) => {
    if (x.metric !== e.metric) return false;
    const apart = Math.abs(Date.parse(x.at) - at);
    return apart < 1000 || (apart <= FIVE_MINUTES && Math.abs(x.value - e.value) < 0.15);
  });
}

/**
 * The readings not saved yet. The same number within a few minutes is the same
 * reading: a scale passes a weigh-in on again later by its own clock.
 */
export function newReadings(data: BioData, weighIns: WeighIn[]): BioEntry[] {
  // Only readings from the same days can match, so a long history stays quick.
  const byDay = new Map<string, BioEntry[]>();
  const add = (e: BioEntry) => {
    const day = String(Math.floor(Date.parse(e.at) / 86400000));
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  };
  data.entries.forEach(add);
  const fresh: BioEntry[] = [];
  for (const e of weighIns.flatMap(weighInEntries)) {
    const day = Math.floor(Date.parse(e.at) / 86400000);
    const near = [day - 1, day, day + 1].flatMap((d) => byDay.get(String(d)) ?? []);
    if (alreadyThere(near, e)) continue;
    fresh.push(e);
    add(e);
  }
  return fresh;
}

/** The person's latest body weight, or null before their first one. */
export function lastWeight(data: BioData): BioEntry | null {
  return entriesFor(data, 'weight')[0] ?? null;
}

/**
 * Whether a weight could be this person's, going by their last one. A family
 * shares a scale, so a weigh-in far from the last is asked about before it is
 * kept. Allows 5%, and more as time goes by, up to 15%. Null when there is no
 * weight to go by.
 */
export function looksLikeYou(last: BioEntry | null, weightLb: number, at: string): boolean | null {
  if (!last) return null;
  const weeks = Math.abs(Date.parse(at) - Date.parse(last.at)) / (7 * 86400000);
  return Math.abs(weightLb / last.value - 1) <= Math.min(0.15, 0.05 + 0.005 * weeks);
}

// ---------- From a spreadsheet ----------

export class WeighInFileError extends Error {}

export type FilePerson = {
  /** As written in the file: empty when the file has no names. */
  name: string;
  label: string;
  /** Newest first. */
  weighIns: WeighIn[];
  /** Ones the scale reader marked as possibly someone else's. Newest first. */
  unsure: WeighIn[];
};

export type WeighInFile = { people: FilePerson[]; skipped: number };

const NOT_WEIGH_INS = 'Valentior can’t find weigh-ins in that file. It needs a date column and a weight_lb or weight_kg column.';

function numberIn(cell: string | undefined): number | undefined {
  const t = cell?.trim().replace(',', '.');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Reads weigh-ins from a CSV file, like the lepulse-scale.csv the scale reader
 * for a computer saves. Several people can be in one file, so they come back
 * apart, for the person to say which one they are.
 */
export function readWeighIns(text: string, now = new Date()): WeighInFile {
  const [head, ...rows] = parseCsv(text);
  const col = new Map((head ?? []).map((h, i) => [h.toLowerCase().replace(/[^a-z0-9]/g, ''), i]));
  const cell = (row: string[], ...names: string[]) => {
    for (const n of names) if (col.has(n)) return row[col.get(n)!];
    return undefined;
  };
  if (!col.has('date') || !(col.has('weightlb') || col.has('weightkg'))) throw new WeighInFileError(NOT_WEIGH_INS);

  const people = new Map<string, FilePerson>();
  let skipped = 0;
  for (const row of rows) {
    const day = cell(row, 'date')?.trim();
    const time = cell(row, 'time')?.trim();
    // A day with no time counts as noon, the same as one typed in by hand.
    const at = parseDate(time ? `${day} ${time}` : day && !/\d:\d/.test(day) ? `${day} 12:00` : day);
    const kg = numberIn(cell(row, 'weightkg'));
    const weightLb = numberIn(cell(row, 'weightlb')) ?? (kg === undefined ? undefined : kg * LB_PER_KG);
    if (!day || !at || at.getTime() > now.getTime() + 60000 || weightLb === undefined) {
      skipped++;
      continue;
    }
    const w: WeighIn = {
      at: at.toISOString(),
      weightLb,
      bodyFatPct: numberIn(cell(row, 'bodyfatpct', 'bodyfat')),
      waterPct: numberIn(cell(row, 'waterpct', 'water')),
      muscleLb: numberIn(cell(row, 'musclelb')),
      boneLb: numberIn(cell(row, 'bonelb')),
    };
    if (!weighInEntries(w).length) {
      skipped++;
      continue;
    }
    const name = cell(row, 'person')?.trim() ?? '';
    const key = name.toLowerCase();
    let p = people.get(key);
    if (!p) {
      p = { name, label: key === 'unknown' ? 'Not recognized' : name || 'No name', weighIns: [], unsure: [] };
      people.set(key, p);
    }
    (/^could be /i.test(cell(row, 'note')?.trim() ?? '') ? p.unsure : p.weighIns).push(w);
  }
  if (!people.size) throw new WeighInFileError(rows.length ? 'None of the rows in that file have a date and a weight Valentior can use.' : 'That file has no weigh-ins in it yet.');
  const newest = (a: WeighIn, b: WeighIn) => b.at.localeCompare(a.at);
  for (const p of people.values()) {
    p.weighIns.sort(newest);
    p.unsure.sort(newest);
  }
  return { people: [...people.values()], skipped };
}
