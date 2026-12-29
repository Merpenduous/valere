import { describe, expect, it } from '@jest/globals';

import type { BioEntry } from '../biometrics';
import {
  bucketed,
  bucketFor,
  changeLabel,
  clampSpan,
  CLOSEST,
  firstSpan,
  fullSpan,
  inView,
  nearest,
  panSpan,
  pointLabel,
  presetsFor,
  presetSpan,
  showsPreset,
  type Span,
  spanLabel,
  spanToNow,
  timeTicks,
  valueScale,
  zoomSpan,
} from '../trend-chart';

const DAY = 86_400_000;
const at = (y: number, m: number, d: number, h = 7) => new Date(y, m - 1, d, h).getTime();
const e = (when: number, value: number): BioEntry => ({ id: `r${when}`, metric: 'weight', value, at: new Date(when).toISOString() });
/** Made-up: a weigh-in every other day for three years, losing a pound a month. */
const THREE_YEARS = Array.from({ length: 548 }, (_, i) => e(new Date(2023, 5, 1 + i * 2, 7).getTime(), 180 - (i * 2) / 30));
const full = fullSpan(THREE_YEARS);
const length = (s: Span) => s.end - s.start;

describe('zooming and dragging', () => {
  const month = presetSpan({ label: 'Month', spoken: '', days: 30 }, full);
  it('keeps the moment under the fingers still', () => {
    const mid = { start: full.start + 300 * DAY, end: full.start + 400 * DAY };
    for (const f of [0, 0.3, 1]) {
      for (const scale of [0.5, 2]) {
        const z = zoomSpan(mid, scale, f, full);
        expect(length(z)).toBeCloseTo(length(mid) / scale, 0);
        expect(z.start + length(z) * f).toBeCloseTo(mid.start + length(mid) * f, 0);
      }
    }
  });
  it('goes from a week to everything and no further, however hard you pinch', () => {
    let s = month;
    for (let i = 0; i < 200; i++) s = zoomSpan(s, 0.9, 0.5, full);
    expect(s).toEqual(full);
    for (let i = 0; i < 200; i++) s = zoomSpan(s, 1.1, 0.2, full);
    expect(length(s)).toBe(CLOSEST);
    expect(s.start).toBeGreaterThanOrEqual(full.start);
  });
  it('ignores a pinch that makes no sense', () => {
    for (const bad of [0, -1, NaN, Infinity]) expect(zoomSpan(month, bad, 0.5, full)).toBe(month);
  });
  it('drags back in time and stops at both ends', () => {
    const back = panSpan(month, 0.5, full);
    expect(back.end).toBeCloseTo(month.end - 15 * DAY, -3);
    expect(length(back)).toBeCloseTo(length(month), 0);
    expect(panSpan(month, -1, full).end).toBe(full.end);
    expect(panSpan(month, 1000, full).start).toBe(full.start);
    expect(clampSpan({ start: 0, end: 1 }, full).start).toBe(full.start);
  });
});

describe('the buttons', () => {
  it('shows only ones shorter than the history', () => {
    expect(presetsFor(full).map((p) => p.label)).toEqual(['Week', 'Month', '3 mo', 'Year']);
    expect(presetsFor(fullSpan(THREE_YEARS.slice(0, 20))).map((p) => p.label)).toEqual(['Week', 'Month']);
    expect(presetsFor(fullSpan(THREE_YEARS.slice(0, 2)))).toEqual([]);
  });
  it('knows which one is showing', () => {
    const [week, month] = presetsFor(full);
    expect(showsPreset(presetSpan(week, full), week, full)).toBe(true);
    expect(showsPreset(presetSpan(week, full), month, full)).toBe(false);
    expect(showsPreset(full, null, full)).toBe(true);
    expect(showsPreset(panSpan(presetSpan(month, full), 0.5, full), month, full)).toBe(false);
  });
  it('opens on the last month, or further out when that is nearly empty', () => {
    expect(length(firstSpan(THREE_YEARS, full))).toBe(30 * DAY);
    const sparse = [e(at(2024, 1, 5), 180), e(at(2025, 11, 1), 171), e(at(2026, 1, 20), 170)];
    expect(length(firstSpan(sparse, fullSpan(sparse)))).toBe(91 * DAY);
    const two = [e(at(2026, 1, 1), 170), e(at(2026, 1, 1, 20), 171)];
    expect(length(firstSpan(two, fullSpan(two)))).toBe(CLOSEST);
    expect(length(fullSpan([]))).toBe(CLOSEST);
  });
});

describe('averaging as you zoom out', () => {
  it('goes from days to weeks to months', () => {
    const days = (n: number) => bucketFor({ start: 0, end: n * DAY });
    expect([7, 30, 62].map(days)).toEqual(['day', 'day', 'day']);
    expect([91, 365].map(days)).toEqual(['week', 'week']);
    expect([730, 3000].map(days)).toEqual(['month', 'month']);
  });
  it('averages by day, week from Monday, and calendar month', () => {
    const list = [e(at(2026, 3, 1), 160), e(at(2026, 3, 2), 150), e(at(2026, 3, 2, 21), 152), e(at(2026, 3, 8), 154), e(at(2026, 4, 1), 140)];
    expect(bucketed(list, 'day').map((p) => [p.value, p.count])).toEqual([[160, 1], [151, 2], [154, 1], [140, 1]]);
    // Mar 1, 2026 is a Sunday, so it belongs to the week before.
    expect(bucketed(list, 'week').map((p) => [p.key, p.value])).toEqual([[at(2026, 2, 23, 0), 160], [at(2026, 3, 2, 0), 152], [at(2026, 3, 30, 0), 140]]);
    expect(bucketed(list, 'month').map((p) => [p.value, p.count])).toEqual([[154, 4], [140, 1]]);
  });
  it('loses no reading and draws few enough points to stay quick', () => {
    for (const b of ['day', 'week', 'month'] as const) expect(bucketed(THREE_YEARS, b).reduce((n, p) => n + p.count, 0)).toBe(548);
    for (const n of [7, 30, 62, 63, 365, 430, 431, 1095]) {
      const s = clampSpan({ start: full.end - n * DAY, end: full.end }, full);
      expect(inView(bucketed(THREE_YEARS, bucketFor(s)), s).line.length).toBeLessThanOrEqual(65);
    }
  });
  it('lets the line run off both edges, and across a stretch with nothing in it', () => {
    const p = bucketed([1, 5, 9, 20].map((d) => e(at(2026, 3, d), 150 + d)), 'day');
    const view = inView(p, { start: at(2026, 3, 4), end: at(2026, 3, 10) });
    expect(view.shown.map((x) => x.value)).toEqual([155, 159]);
    expect(view.line).toHaveLength(4);
    const empty = inView(p, { start: at(2026, 3, 11), end: at(2026, 3, 19) });
    expect([empty.shown.length, empty.line.length]).toEqual([0, 2]);
    expect(inView(p, { start: at(2027, 1, 1), end: at(2027, 2, 1) })).toEqual({ shown: [], line: [] });
  });
});

describe('the marks around it', () => {
  it('uses a few round numbers that hold every value', () => {
    for (const values of [[151.2, 154.9], [150, 150], [92.5, 260], [22.1, 22.4], [0.5], [7.9, 8.1]]) {
      const s = valueScale(values, 1);
      expect(s.low).toBeLessThanOrEqual(Math.min(...values));
      expect(s.high).toBeGreaterThanOrEqual(Math.max(...values));
      expect(s.ticks.length).toBeGreaterThanOrEqual(3);
      expect(s.ticks.length).toBeLessThanOrEqual(6);
      expect(s.high).toBeGreaterThan(s.low);
    }
    expect(valueScale([151.2, 154.9], 1).ticks).toEqual([150, 152, 154, 156]);
    expect(valueScale([], 0).ticks.length).toBeGreaterThan(1);
  });
  it('marks days, dates, months, then years, and never too many', () => {
    const last = (days: number) => timeTicks({ start: at(2026, 6, 15) - days * DAY, end: at(2026, 6, 15) }).map((t) => t.label);
    expect(last(7)).toHaveLength(7);
    expect(last(30)).toEqual(['May 18', 'May 25', 'Jun 1', 'Jun 8', 'Jun 15']);
    expect(last(91)).toEqual(['Apr', 'May', 'Jun']);
    expect(last(365)).toEqual(['Jul', 'Sep', 'Nov', '2026', 'Mar', 'May']);
    expect(last(1500)).toEqual(['2023', '2024', '2025', '2026']);
    for (let d = 7; d < 4000; d += 13) {
      expect(last(d).length).toBeLessThanOrEqual(11);
      if (d >= 60) expect(last(d).length).toBeGreaterThan(0);
    }
  });
  it('keeps marks on the same dates while dragging', () => {
    const a = timeTicks({ start: at(2026, 4, 1), end: at(2026, 6, 5) });
    const b = timeTicks({ start: at(2026, 4, 9), end: at(2026, 6, 13) });
    const both = (t: number) => t >= at(2026, 4, 9) && t <= at(2026, 6, 5);
    expect(a.filter((t) => both(t.at))).toEqual(b.filter((t) => both(t.at)));
  });
  it('says what is showing and how it changed', () => {
    expect(spanLabel({ start: at(2026, 3, 1), end: at(2026, 3, 28) })).toBe('Mar 1 to Mar 28, 2026');
    expect(spanLabel({ start: at(2025, 3, 1), end: at(2026, 3, 28) })).toBe('Mar 1, 2025 to Mar 28, 2026');
    const p = (when: number, value: number) => ({ key: when, at: when, value, count: 1 });
    expect(changeLabel([p(at(2026, 3, 1), 150), p(at(2026, 3, 29), 146.62)], 'lb', 1)).toBe('Down 3.4 lb over 4 weeks');
    expect(changeLabel([p(at(2024, 3, 1), 30), p(at(2026, 9, 1), 31)], '%', 1)).toBe('Up 1 point over 2.5 years');
    expect(changeLabel([p(at(2026, 3, 1), 150), p(at(2026, 3, 2), 150.01)], 'lb', 1)).toBe('Steady over 1 day');
    expect(changeLabel([p(at(2025, 3, 1), 150), p(at(2026, 2, 27), 140)], 'lb', 1)).toBe('Down 10 lb over 1 year');
    expect(changeLabel([p(at(2026, 3, 1), 150)], 'lb', 1)).toBeNull();
    const m = { key: at(2026, 3, 1, 0), at: at(2026, 3, 14), value: 150, count: 9 };
    expect([pointLabel(m, 'month'), pointLabel(m, 'week'), pointLabel(m, 'day')]).toEqual(['March 2026', 'Week of Mar 1, 2026', 'Mar 1, 2026']);
  });
  it('finds the point nearest a tap', () => {
    const p = bucketed([1, 5, 9].map((d) => e(at(2026, 3, d), 150 + d)), 'day');
    expect(nearest(p, at(2026, 3, 6))?.value).toBe(155);
    expect(nearest([], 0)).toBeNull();
  });
});

describe('under a choice of dates', () => {
  const now = at(2026, 12, 29, 14);
  it('runs up to now even when the last reading is older, and never less than a week', () => {
    expect(spanToNow([e(at(2026, 9, 1), 180), e(at(2026, 11, 1), 178)], now)).toEqual({ start: at(2026, 9, 1), end: now });
    expect(spanToNow([e(at(2026, 12, 28), 180)], now)).toEqual({ start: now - CLOSEST, end: now });
    expect(spanToNow([], now)).toEqual({ start: now - CLOSEST, end: now });
  });
  it('can show the best of a week in place of its average', () => {
    const week = [e(at(2026, 12, 21), 50), e(at(2026, 12, 23), 60)];
    expect(bucketed(week, 'week').map((p) => p.value)).toEqual([55]);
    expect(bucketed(week, 'week', 'max').map((p) => [p.value, p.count])).toEqual([[60, 2]]);
  });
  it('marks minutes in halves and quarters, not tens', () => {
    expect(valueScale([600, 700], 0, [15, 30, 60, 120]).ticks).toEqual([600, 660, 720]);
    expect(valueScale([450], 0, [30, 60, 120]).ticks).toEqual([420, 450, 480]);
  });
  it('gives no room below zero to what can’t go there', () => {
    expect(valueScale([0, 1], 0).low).toBe(0);
    expect(valueScale([-5, 3], 0).low).toBeLessThan(-4);
  });
  it('words a change its own way when asked', () => {
    const shown = bucketed([e(at(2026, 12, 1), 620), e(at(2026, 12, 29), 600)], 'day');
    expect(changeLabel(shown, '', 0, (by) => `${Math.abs(by)} ${by < 0 ? 'quicker' : 'slower'}`)).toBe('20 quicker over 4 weeks');
  });
});
