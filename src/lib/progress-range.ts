// How far back Progress looks, and how that stretch is cut into the columns of
// its charts. Everything on the page uses the same stretch, so the numbers
// always agree with each other. Pure functions only; weeks run Monday to
// Sunday in local time, like everywhere else in the app.
import './local-storage';

import type { Span } from './trend-chart';

export type RangeId = '4w' | '3m' | '6m' | '1y' | 'all';

export const RANGES: { id: RangeId; label: string; spoken: string; before: string }[] = [
  { id: '4w', label: '4 wk', spoken: 'the last 4 weeks', before: 'the 4 weeks before' },
  { id: '3m', label: '3 mo', spoken: 'the last 3 months', before: 'the 3 months before' },
  { id: '6m', label: '6 mo', spoken: 'the last 6 months', before: 'the 6 months before' },
  { id: '1y', label: 'Year', spoken: 'the last year', before: 'the year before' },
  { id: 'all', label: 'All', spoken: 'everything so far', before: '' },
];

export const rangeOf = (id: RangeId) => RANGES.find((r) => r.id === id) ?? RANGES[1];

const WEEKS: Partial<Record<RangeId, number>> = { '4w': 4, '3m': 13, '6m': 26 };

export type Unit = 'week' | 'month' | 'quarter';

/** A stretch of time to look at, and the one before it to compare with. Both end part-way through a week in the same place, so a Monday is never held against a whole week. */
export type Window = { id: RangeId; start: number; end: number; unit: Unit; before: Span | null };

const DAY = 86_400_000;

/** The Monday, first of the month or first of the quarter a moment is in, at midnight. */
export function unitStart(at: number, unit: Unit): Date {
  const d = new Date(at);
  if (unit === 'week') return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return new Date(d.getFullYear(), unit === 'month' ? d.getMonth() : d.getMonth() - (d.getMonth() % 3), 1);
}

function step(d: Date, unit: Unit, by: number): Date {
  return unit === 'week' ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * by) : new Date(d.getFullYear(), d.getMonth() + by * (unit === 'month' ? 1 : 3), 1);
}

/** The most columns that still fit a small phone. */
const MOST_COLUMNS = 27;

/** The stretch for a choice. `first` is the earliest thing there is, which is where "All" begins. */
export function windowFor(id: RangeId, now: Date, first: number | null): Window {
  const end = now.getTime();
  const weeks = WEEKS[id];
  if (weeks) {
    const start = step(unitStart(end, 'week'), 'week', 1 - weeks);
    const back = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7 * weeks, d.getHours(), d.getMinutes(), d.getSeconds()).getTime();
    return { id, start: start.getTime(), end, unit: 'week', before: { start: back(start), end: back(now) } };
  }
  if (id === '1y') {
    const start = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    // Feb 29 a year earlier is Feb 28, not March 1.
    const lastDay = new Date(now.getFullYear() - 1, now.getMonth() + 1, 0).getDate();
    const before = new Date(now.getFullYear() - 1, now.getMonth(), Math.min(now.getDate(), lastDay), now.getHours(), now.getMinutes(), now.getSeconds());
    return { id, start: start.getTime(), end, unit: 'month', before: { start: new Date(now.getFullYear() - 1, now.getMonth() - 11, 1).getTime(), end: before.getTime() } };
  }
  const from = first === null ? end : Math.min(first, end);
  const days = (end - from) / DAY;
  const unit: Unit = days <= (MOST_COLUMNS - 1) * 7 ? 'week' : days <= (MOST_COLUMNS - 1) * 30 ? 'month' : 'quarter';
  return { id, start: unitStart(from, unit).getTime(), end, unit, before: null };
}

export const within = (at: number, s: Span) => at >= s.start && at <= s.end;

/** One column of a chart: a week, a month or three months. */
export type Column = {
  key: number;
  start: number;
  /** The first moment after it. */
  end: number;
  /** Under the column: "11/23", "Nov", "Oct ’25". */
  label: string;
  /** Read out and shown when it is tapped: "Week of Nov 23", "November 2026". */
  name: string;
  /** Still going on. */
  current: boolean;
};

const say = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(undefined, o);

function names(d: Date, unit: Unit, now: Date): Pick<Column, 'label' | 'name'> {
  if (unit === 'week') {
    const year = d.getFullYear() === now.getFullYear() ? undefined : ('numeric' as const);
    return { label: `${d.getMonth() + 1}/${d.getDate()}`, name: `Week of ${say(d, { month: 'short', day: 'numeric', year })}` };
  }
  if (unit === 'month') return { label: say(d, { month: 'short' }), name: say(d, { month: 'long', year: 'numeric' }) };
  const last = new Date(d.getFullYear(), d.getMonth() + 2, 1);
  return { label: `${say(d, { month: 'short' })} ’${String(d.getFullYear()).slice(2)}`, name: `${say(d, { month: 'short' })} to ${say(last, { month: 'short', year: 'numeric' })}` };
}

/**
 * The columns for a stretch, oldest first, empty ones included so a gap looks
 * like a gap. They begin with `first`, the earliest of whatever is being
 * charted: the weeks before someone started are not shown as weeks of nothing.
 */
export function columnsFor(w: Window, first: number | null): Column[] {
  const now = new Date(w.end);
  const from = first !== null && first > w.start && first <= w.end ? first : w.start;
  const out: Column[] = [];
  for (let d = unitStart(from, w.unit); d.getTime() <= w.end; d = step(d, w.unit, 1)) {
    const end = step(d, w.unit, 1).getTime();
    out.push({ key: d.getTime(), start: d.getTime(), end, ...names(d, w.unit, now), current: end > w.end });
  }
  return out;
}

/** Which column a moment falls in, or -1. */
export function columnOf(columns: Column[], at: number): number {
  return columns.findIndex((c) => at >= c.start && at < c.end);
}

/** Weeks from the first of `columns` to now, at least one, for "about 9 a week". */
export function weeksIn(columns: Column[], w: Window): number {
  return columns.length ? Math.max(1, (w.end - columns[0].start) / (7 * DAY)) : 1;
}

export const UNIT_WORD: Record<Unit, string> = { week: 'week', month: 'month', quarter: '3 months' };

// ---------- What was left open, kept on the phone ----------

const rangeKey = (userId: string) => `valere.progressRange.${userId}`;

export function loadRange(userId: string): RangeId {
  try {
    const raw = localStorage.getItem(rangeKey(userId));
    return RANGES.find((r) => r.id === raw)?.id ?? '3m';
  } catch {
    return '3m';
  }
}

export function saveRange(userId: string, id: RangeId): void {
  try {
    localStorage.setItem(rangeKey(userId), id);
  } catch {
    // The next visit starts at 3 months.
  }
}
