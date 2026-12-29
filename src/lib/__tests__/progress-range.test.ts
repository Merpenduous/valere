import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { columnOf, columnsFor, loadRange, type RangeId, RANGES, saveRange, unitStart, weeksIn, windowFor } from '../progress-range';

jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k), clear: () => kept.clear() },
});
beforeEach(() => kept.clear());

const DAY = 86_400_000;
/** A Tuesday afternoon. */
const NOW = new Date(2026, 11, 29, 14, 30);
const d = (y: number, m: number, day: number, h = 0, min = 0) => new Date(y, m - 1, day, h, min).getTime();

describe('the stretch being looked at', () => {
  it('starts on a Monday and counts this week as one of them', () => {
    expect(windowFor('4w', NOW, null)).toMatchObject({ start: d(2026, 12, 7), end: NOW.getTime(), unit: 'week' });
    expect(windowFor('3m', NOW, null).start).toBe(d(2026, 10, 5));
    expect(columnsFor(windowFor('3m', NOW, null), null)).toHaveLength(13);
    expect(columnsFor(windowFor('6m', NOW, null), null)).toHaveLength(26);
  });
  it('compares with a stretch that stops at the same point of its week', () => {
    // Across the change of clocks on Nov 1.
    expect(windowFor('4w', NOW, null).before).toEqual({ start: d(2026, 11, 9), end: d(2026, 12, 1, 14, 30) });
    expect(windowFor('3m', NOW, null).before).toEqual({ start: d(2026, 7, 6), end: d(2026, 9, 29, 14, 30) });
  });
  it('shows a year as twelve months, this one included', () => {
    const w = windowFor('1y', NOW, null);
    expect(w).toMatchObject({ start: d(2026, 1, 1), unit: 'month', before: { start: d(2025, 1, 1), end: d(2025, 12, 29, 14, 30) } });
    expect(columnsFor(w, null)).toHaveLength(12);
    // The day after Feb 28 a year ago is not a day of February.
    expect(windowFor('1y', new Date(2028, 1, 29, 9), null).before?.end).toBe(d(2027, 2, 28, 9));
  });
  it('fits everything there is into columns a small phone can show', () => {
    for (const days of [0, 3, 40, 180, 183, 400, 779, 781, 1500, 2300]) {
      const first = NOW.getTime() - days * DAY;
      const w = windowFor('all', NOW, first);
      const columns = columnsFor(w, first);
      expect(w.before).toBeNull();
      expect(columns.length).toBeGreaterThan(0);
      expect(columns.length).toBeLessThanOrEqual(28);
      expect(columnOf(columns, first)).toBe(0);
      expect(columnOf(columns, NOW.getTime())).toBe(columns.length - 1);
    }
    expect(windowFor('all', NOW, d(2026, 9, 1)).unit).toBe('week');
    expect(windowFor('all', NOW, d(2025, 9, 1)).unit).toBe('month');
    expect(windowFor('all', NOW, d(2022, 9, 1)).unit).toBe('quarter');
  });
});

describe('the columns', () => {
  it('sit end to end, so nothing is counted twice or missed', () => {
    for (const { id } of RANGES) {
      const columns = columnsFor(windowFor(id, NOW, d(2024, 2, 10)), null);
      columns.slice(1).forEach((c, i) => expect(c.start).toBe(columns[i].end));
      expect(columns.filter((c) => c.current)).toEqual([columns[columns.length - 1]]);
    }
  });
  it('begin when the thing being drawn began, not before', () => {
    const w = windowFor('3m', NOW, null);
    expect(columnsFor(w, d(2026, 12, 10, 8)).map((c) => c.label)).toEqual(['12/7', '12/14', '12/21', '12/28']);
    // Started long ago, or everything is older than the stretch: all of it shows.
    expect(columnsFor(w, d(2020, 1, 1))).toHaveLength(13);
  });
  it('are named in words', () => {
    const names = (id: RangeId, first: number) => columnsFor(windowFor(id, NOW, first), first).map((c) => c.name);
    expect(names('4w', d(2026, 1, 1))[0]).toBe('Week of Dec 7');
    expect(names('1y', d(2020, 1, 1)).slice(-1)).toEqual(['December 2026']);
    expect(names('all', d(2022, 9, 5))[0]).toBe('Jul to Sep 2022');
  });
  it('know how long they cover', () => {
    const w = windowFor('4w', NOW, null);
    expect(weeksIn(columnsFor(w, null), w)).toBeCloseTo(3.23, 1);
    expect(weeksIn(columnsFor(w, NOW.getTime()), w)).toBe(1);
  });
  it('puts Sunday night in the week before and Monday in the next', () => {
    expect(unitStart(d(2026, 12, 27, 23, 59), 'week').getTime()).toBe(d(2026, 12, 21));
    expect(unitStart(d(2026, 12, 28), 'week').getTime()).toBe(d(2026, 12, 28));
  });
});

describe('remembering the choice', () => {
  it('is kept for each person, and falls back to 3 months', () => {
    expect(loadRange('me')).toBe('3m');
    saveRange('me', '1y');
    expect(loadRange('me')).toBe('1y');
    expect(loadRange('you')).toBe('3m');
    kept.set('valere.progressRange.me', 'nonsense');
    expect(loadRange('me')).toBe('3m');
  });
});
