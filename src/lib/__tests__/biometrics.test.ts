import { describe, expect, it } from '@jest/globals';

import {
  addCustomMetric,
  allMetrics,
  type BioData,
  type BioEntry,
  entriesFor,
  formatReading,
  METRICS,
  parseBioData,
  parseReading,
  readingTime,
  removeCustomMetric,
  trendFor,
  trendIsGood,
  trendLabel,
} from '../biometrics';

const def = (key: string) => METRICS.find((m) => m.key === key)!;
const e = (metric: string, value: number, at: string, value2?: number): BioEntry => ({
  id: `${metric}-${at}`,
  metric,
  value,
  at,
  ...(value2 !== undefined ? { value2 } : {}),
});

describe('parseReading', () => {
  it('reads a weight and rounds it', () => {
    expect(parseReading(def('weight'), '182.46')).toEqual({ value: 182.5 });
    expect(parseReading(def('weight'), '182,4')).toEqual({ value: 182.4 });
  });
  it('rejects blanks and impossible values', () => {
    expect(parseReading(def('weight'), '')).toHaveProperty('error');
    expect(parseReading(def('weight'), '9000')).toHaveProperty('error');
    expect(parseReading(def('restingHr'), 'abc')).toHaveProperty('error');
  });
  it('needs both blood pressure numbers, top higher', () => {
    expect(parseReading(def('bloodPressure'), '120', '80')).toEqual({ value: 120, value2: 80 });
    expect(parseReading(def('bloodPressure'), '120', '')).toHaveProperty('error');
    expect(parseReading(def('bloodPressure'), '80', '120')).toHaveProperty('error');
  });
});

describe('custom metrics', () => {
  const empty: BioData = { v: 1, entries: [], custom: [] };
  it('adds one with a unique key and refuses duplicates', () => {
    const a = addCustomMetric(empty, 'Grip strength', 'lb');
    if ('error' in a) throw new Error(a.error);
    expect(a.metric).toEqual({ key: 'custom:grip-strength', label: 'Grip strength', unit: 'lb' });
    expect(allMetrics(a.data).some((m) => m.key === 'custom:grip-strength' && m.custom)).toBe(true);
    expect(addCustomMetric(a.data, 'grip strength', 'kg')).toHaveProperty('error');
    expect(addCustomMetric(a.data, 'Body weight', 'lb')).toHaveProperty('error');
    expect(addCustomMetric(empty, '  ', '')).toHaveProperty('error');
  });
  it('is rebuilt from its readings and removed with them', () => {
    const data = parseBioData({
      v: 1,
      entries: [{ ...e('custom:grip', 90, '2026-11-20T12:00:00Z'), label: 'Grip', unit: 'lb' }, e('weight', 180, '2026-11-20T12:00:00Z')],
    });
    expect(data.custom).toEqual([{ key: 'custom:grip', label: 'Grip', unit: 'lb' }]);
    const after = removeCustomMetric(data, 'custom:grip');
    expect(after.custom).toEqual([]);
    expect(after.entries.map((x) => x.metric)).toEqual(['weight']);
  });
});

describe('parseBioData', () => {
  it('drops junk', () => {
    expect(parseBioData(null)).toEqual({ v: 1, entries: [], custom: [] });
    const d = parseBioData({ entries: [{ id: 'x', metric: 'weight', value: 'heavy', at: 'now' }, e('weight', 180, '2026-11-01T12:00:00Z')] });
    expect(d.entries).toHaveLength(1);
  });
});

describe('trends', () => {
  const weights = [
    e('weight', 190, '2026-10-01T12:00:00Z'),
    e('weight', 186, '2026-10-30T12:00:00Z'),
    e('weight', 184, '2026-11-20T12:00:00Z'),
    e('weight', 183.5, '2026-11-29T12:00:00Z'),
  ];
  const data: BioData = { v: 1, custom: [], entries: weights };
  it('compares the latest with the reading closest to 30 days before', () => {
    const t = trendFor(entriesFor(data, 'weight'), def('weight'))!;
    expect(t).toMatchObject({ change: -2.5, sinceDays: 30, word: 'down' });
    expect(trendLabel(def('weight'), t)).toBe('-2.5 lb in 30 days');
    expect(trendIsGood(def('weight'), t)).toBeNull();
  });
  it('knows lower is better for resting heart rate', () => {
    const hr = [e('restingHr', 64, '2026-11-01T12:00:00Z'), e('restingHr', 60, '2026-11-29T12:00:00Z')];
    const t = trendFor(entriesFor({ v: 1, custom: [], entries: hr }, 'restingHr'), def('restingHr'))!;
    expect(trendIsGood(def('restingHr'), t)).toBe(true);
  });
  it('shows both blood pressure numbers', () => {
    const bp = [e('bloodPressure', 130, '2026-11-01T12:00:00Z', 85), e('bloodPressure', 122, '2026-11-29T12:00:00Z', 79)];
    const t = trendFor(entriesFor({ v: 1, custom: [], entries: bp }, 'bloodPressure'), def('bloodPressure'))!;
    expect(trendLabel(def('bloodPressure'), t)).toBe('-8/-6 mmHg in 28 days');
    expect(formatReading(def('bloodPressure'), bp[1])).toBe('122/79 mmHg');
  });
  it('needs two readings', () => {
    expect(trendFor([weights[0]], def('weight'))).toBeNull();
  });
});

describe('readingTime', () => {
  const now = new Date(2026, 10, 29, 8, 30);
  it('uses now for today and noon for earlier days', () => {
    expect(readingTime('2026-11-29', now)).toBe(now.toISOString());
    expect(readingTime('2026-11-20', now)).toBe(new Date(2026, 10, 20, 12).toISOString());
  });
  it('rejects future and impossible dates', () => {
    expect(readingTime('2026-12-01', now)).toBeNull();
    expect(readingTime('2026-02-30', now)).toBeNull();
    expect(readingTime('yesterday', now)).toBeNull();
  });
});
