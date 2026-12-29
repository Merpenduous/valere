// The numbers behind the chart you can zoom: which stretch of time is showing,
// what is averaged at that zoom, and where the axis marks go. Pure, so it is
// tested without a phone. components/trend-chart.tsx draws it.

const DAY = 86_400_000;

/** Anything that can be drawn as a line: a weigh-in, a night, the top weight of a workout. */
export type Reading = { at: string; value: number };

/** A stretch of time, in milliseconds. */
export type Span = { start: number; end: number };
export type Bucket = 'day' | 'week' | 'month';
export type TrendPoint = {
  key: number;
  /** The middle of the readings it stands for. */
  at: number;
  value: number;
  /** Readings averaged into it. */
  count: number;
};

/** Zooming in stops at a week. */
export const CLOSEST = 7 * DAY;

/** All there is to look at: the first reading to the latest, and never less than a week. */
export function fullSpan(entries: Reading[]): Span {
  let start = Infinity;
  let end = -Infinity;
  for (const e of entries) {
    const at = Date.parse(e.at);
    start = Math.min(start, at);
    end = Math.max(end, at);
  }
  if (!Number.isFinite(end)) return { start: 0, end: CLOSEST };
  return { start: Math.min(start, end - CLOSEST), end };
}

/** All there is up to now, for a chart that sits under a choice of dates: its right edge is today, even when the last reading is older. */
export function spanToNow(entries: Reading[], now: number): Span {
  const full = fullSpan(entries);
  const end = entries.length ? Math.max(full.end, now) : now;
  const first = entries.length ? Math.min(...entries.map((e) => Date.parse(e.at))) : now;
  return { start: Math.min(first, end - CLOSEST), end };
}

/** Keeps a span inside everything there is, without changing how much it shows unless it has to. */
export function clampSpan(s: Span, full: Span): Span {
  const length = Math.min(Math.max(s.end - s.start, CLOSEST), full.end - full.start);
  const end = Math.min(Math.max(s.end, full.start + length), full.end);
  return { start: end - length, end };
}

/**
 * Zooms by a pinch. `scale` over 1 is fingers moving apart, which shows less
 * time. The moment under the fingers (`at`, 0 for the left edge to 1 for the
 * right) stays under them.
 */
export function zoomSpan(s: Span, scale: number, at: number, full: Span): Span {
  if (!(scale > 0) || !Number.isFinite(scale)) return s;
  const now = s.end - s.start;
  const length = Math.min(Math.max(now / scale, CLOSEST), full.end - full.start);
  const still = s.start + now * at;
  return clampSpan({ start: still - length * at, end: still + length * (1 - at) }, full);
}

/** Drags the chart sideways. `by` is a share of its width: dragging right looks further back. */
export function panSpan(s: Span, by: number, full: Span): Span {
  const move = (s.end - s.start) * by;
  return clampSpan({ start: s.start - move, end: s.end - move }, full);
}

export type Preset = { label: string; spoken: string; days: number };
const PRESETS: Preset[] = [
  { label: 'Week', spoken: 'the last week', days: 7 },
  { label: 'Month', spoken: 'the last month', days: 30 },
  { label: '3 mo', spoken: 'the last 3 months', days: 91 },
  { label: 'Year', spoken: 'the last year', days: 365 },
];

/** The buttons worth showing: ones shorter than the history there is. */
export function presetsFor(full: Span): Preset[] {
  return PRESETS.filter((p) => p.days * DAY < full.end - full.start);
}

export function presetSpan(p: Preset | null, full: Span): Span {
  return p ? clampSpan({ start: full.end - p.days * DAY, end: full.end }, full) : full;
}

/** Whether the chart is showing just this button's stretch, so the button reads as chosen. */
export function showsPreset(s: Span, p: Preset | null, full: Span): boolean {
  const want = presetSpan(p, full);
  const near = (want.end - want.start) * 0.01;
  return Math.abs(s.start - want.start) < near && Math.abs(s.end - want.end) < near;
}

/** Where the chart opens: the last month, or further out when that holds fewer than two days with a reading. */
export function firstSpan(entries: Reading[], full: Span): Span {
  const days = bucketed(entries, 'day');
  for (const p of presetsFor(full).filter((x) => x.days >= 30)) {
    const s = presetSpan(p, full);
    if (days.filter((d) => d.at >= s.start).length >= 2) return s;
  }
  return full;
}

/** Up close every day shows. Further out, days run together, so weeks and then months are averaged. */
export function bucketFor(s: Span): Bucket {
  const days = (s.end - s.start) / DAY;
  return days <= 62 ? 'day' : days <= 430 ? 'week' : 'month';
}

function bucketStart(at: number, b: Bucket): number {
  const d = new Date(at);
  if (b === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  // Weeks start on Monday, like the rest of Valere.
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (b === 'week' ? (d.getDay() + 6) % 7 : 0)).getTime();
}

/** Every reading averaged by day, week or month, oldest first, or the highest of each with `how` as max. Whole weeks and months, so a point never changes as you drag. */
export function bucketed(entries: Reading[], b: Bucket, how: 'mean' | 'max' = 'mean'): TrendPoint[] {
  const sums = new Map<number, { at: number; value: number; count: number }>();
  for (const e of entries) {
    const at = Date.parse(e.at);
    const key = bucketStart(at, b);
    const s = sums.get(key);
    if (s) {
      s.at += at;
      s.value = how === 'max' ? Math.max(s.value, e.value) : s.value + e.value;
      s.count++;
    } else sums.set(key, { at, value: e.value, count: 1 });
  }
  return [...sums]
    .map(([key, s]) => ({ key, at: s.at / s.count, value: how === 'max' ? s.value : s.value / s.count, count: s.count }))
    .sort((a, z) => a.at - z.at);
}

/** The points in view, with one more on each side so the line runs off the edge instead of stopping short. */
export function inView(points: TrendPoint[], s: Span): { shown: TrendPoint[]; line: TrendPoint[] } {
  const first = points.findIndex((p) => p.at >= s.start);
  let last = points.length - 1;
  while (last >= 0 && points[last].at > s.end) last--;
  if (first === -1 || last < first) {
    // Nothing in view: the line still crosses if there are readings on both sides.
    const before = points.filter((p) => p.at < s.start).slice(-1);
    const after = points.filter((p) => p.at > s.end).slice(0, 1);
    return { shown: [], line: before.length && after.length ? [...before, ...after] : [] };
  }
  return { shown: points.slice(first, last + 1), line: points.slice(Math.max(0, first - 1), last + 2) };
}

export type Scale = { low: number; high: number; ticks: number[] };

/**
 * Round numbers for the side of the chart, a few of them, around these values.
 * `steps` are the gaps to choose from for things that aren't counted in tens,
 * like minutes and seconds; the smallest of them is also the least it covers.
 */
export function valueScale(values: number[], decimals: number, steps?: number[]): Scale {
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  // A day's wobble shouldn't look like a mountain.
  const least = steps ? steps[0] * 2 : decimals > 0 ? 2 : 6;
  const extra = Math.max(0, least - (max - min)) / 2;
  const lo = min - extra;
  const hi = max + extra;
  const rough = (hi - lo) / 3;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = steps?.find((x) => x >= rough - 1e-9) ?? [1, 2, 5, 10].map((m) => m * ten).find((x) => x >= rough - 1e-9)!;
  // Nothing that can't go below zero is given room below it.
  const low = min >= 0 ? Math.max(0, Math.floor(lo / step + 1e-9) * step) : Math.floor(lo / step + 1e-9) * step;
  const high = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let i = 0; low + i * step <= high + step / 1000; i++) ticks.push(Math.round((low + i * step) * 1000) / 1000);
  return { low, high, ticks };
}

const say = (at: number | Date, o: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString(undefined, o);

/** Marks along the bottom: days up close, then dates, months and years. They stay on the same dates as you drag. */
export function timeTicks(s: Span): { at: number; label: string }[] {
  const days = (s.end - s.start) / DAY;
  const out: { at: number; label: string }[] = [];
  const add = (d: Date, label: string) => {
    if (d.getTime() >= s.start && d.getTime() <= s.end) out.push({ at: d.getTime(), label });
  };
  const from = new Date(s.start);
  if (days <= 10) {
    for (let i = 0; i <= days + 1; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      add(d, say(d, { weekday: 'short' }));
    }
  } else if (days <= 75) {
    const every = days <= 35 ? 1 : 2;
    const monday = new Date(bucketStart(s.start, 'week'));
    for (let i = 0; i <= days / 7 + 1; i++) {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i * 7);
      // Counted from a fixed Monday, so the same weeks are marked wherever the chart is.
      if (Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY - 4) / 7) % every === 0) add(d, say(d, { month: 'short', day: 'numeric' }));
    }
  } else if (days <= 900) {
    const months = days / 30.4;
    const every = months <= 6 ? 1 : months <= 13 ? 2 : months <= 20 ? 3 : 6;
    for (let i = 0; i <= months + 1; i++) {
      const d = new Date(from.getFullYear(), from.getMonth() + i, 1);
      if (d.getMonth() % every === 0) add(d, d.getMonth() === 0 ? String(d.getFullYear()) : say(d, { month: 'short' }));
    }
  } else {
    const every = Math.ceil(days / 365 / 6);
    for (let y = from.getFullYear(); y <= new Date(s.end).getFullYear(); y++) if (y % every === 0) add(new Date(y, 0, 1), String(y));
  }
  return out;
}

/** "Dec 1 to Dec 28, 2026", with the year on both when they differ. */
export function spanLabel(s: Span): string {
  const sameYear = new Date(s.start).getFullYear() === new Date(s.end).getFullYear();
  const long: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  return `${say(s.start, sameYear ? { month: 'short', day: 'numeric' } : long)} to ${say(s.end, long)}`;
}

export const BUCKET_LABEL: Record<Bucket, string | null> = { day: null, week: 'weekly averages', month: 'monthly averages' };
export const BEST_LABEL: Record<Bucket, string | null> = { day: null, week: 'best of each week', month: 'best of each month' };

/** What a point stands for: "Dec 8", "Week of Dec 7", "December 2026". */
export function pointLabel(p: TrendPoint, b: Bucket): string {
  if (b === 'month') return say(p.key, { month: 'long', year: 'numeric' });
  const day = say(p.key, { month: 'short', day: 'numeric', year: 'numeric' });
  return b === 'week' ? `Week of ${day}` : day;
}

function howLong(ms: number): string {
  const days = Math.max(1, Math.round(ms / DAY));
  const n = (x: number, word: string) => `${x} ${word}${x === 1 ? '' : 's'}`;
  if (days < 14) return n(days, 'day');
  if (days < 61) return n(Math.round(days / 7), 'week');
  if (days >= 350 && days <= 380) return '1 year';
  if (days < 700) return n(Math.round(days / 30.4), 'month');
  const years = Math.round((days / 365.25) * 2) / 2;
  return `${years} years`;
}

/** "Down 3.4 lb over 4 weeks", from the first point in view to the last. Null with fewer than two. `say` words the change itself for things like pace: "0:20 a mile quicker". */
export function changeLabel(shown: TrendPoint[], unit: string, decimals: number, say?: (change: number) => string): string | null {
  if (shown.length < 2) return null;
  const [a, z] = [shown[0], shown[shown.length - 1]];
  const f = 10 ** decimals;
  const change = Math.round((z.value - a.value) * f) / f;
  const over = `over ${howLong(z.at - a.at)}`;
  if (change === 0) return `Steady ${over}`;
  if (say) return `${say(change)} ${over}`;
  const size = Math.abs(change);
  const amount = `${size}${unit === '%' ? (size === 1 ? ' point' : ' points') : unit ? ` ${unit}` : ''}`;
  return `${change > 0 ? 'Up' : 'Down'} ${amount} ${over}`;
}

/** The change a chart opened on this stretch says it shows, so a number elsewhere never disagrees with it. Null with fewer than two points. */
export function changeOver(entries: Reading[], range: Span, decimals: number): number | null {
  if (!entries.length) return null;
  const span = clampSpan(range, spanToNow(entries, range.end));
  const { shown } = inView(bucketed(entries, bucketFor(span)), span);
  const f = 10 ** decimals;
  return shown.length < 2 ? null : Math.round((shown[shown.length - 1].value - shown[0].value) * f) / f;
}

/** The point nearest a moment, for a tap. */
export function nearest(points: TrendPoint[], at: number): TrendPoint | null {
  return points.reduce<TrendPoint | null>((best, p) => (!best || Math.abs(p.at - at) < Math.abs(best.at - at) ? p : best), null);
}
