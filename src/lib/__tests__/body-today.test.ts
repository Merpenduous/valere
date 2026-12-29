import { describe, expect, it, jest } from '@jest/globals';

import type { BioData, BioEntry } from '../biometrics';
import { lastNight, otherNumbers, sleepLine, weightLine } from '../body-today';
import type { SleepEntry } from '../sleep';

jest.mock('../local-storage', () => ({}));

const NOW = new Date(2026, 11, 28, 9, 0);
const at = (daysAgo: number, h = 6) => new Date(2026, 11, 28 - daysAgo, h, 20).toISOString();
let n = 0;
const r = (metric: string, value: number, daysAgo: number, extra: Partial<BioEntry> = {}): BioEntry => ({ id: `e${n++}`, metric, value, at: at(daysAgo), ...extra });
const body = (...entries: BioEntry[]): BioData => ({ v: 1, entries, custom: [] });
const night = (date: string, minutes = 436): SleepEntry => ({ night: date, bedtime: new Date(2026, 11, 27, 22, 48).getTime(), wakeTime: new Date(2026, 11, 28, 6, 4).getTime(), minutes, source: 'phone' });

describe('sleep at the top of Today', () => {
  it('is last night’s, and an older night is never passed off as it', () => {
    expect(lastNight([night('2026-12-27'), night('2026-12-26')], NOW)?.night).toBe('2026-12-27');
    expect(lastNight([night('2026-12-26')], NOW)).toBeNull();
    // At 1 AM the night is not over: the last one is the night before.
    expect(lastNight([night('2026-12-27'), night('2026-12-26')], new Date(2026, 11, 28, 1, 0))?.night).toBe('2026-12-26');
  });

  it('says a guess from the phone is one to check', () => {
    expect(sleepLine(night('2026-12-27'), null)).toMatchObject({ value: '7h 16m', state: 'saved' });
    const guess = { ...night('2026-12-27'), phoneDown: 0, phoneUp: 0, wakeUps: 0 };
    expect(sleepLine(null, guess as never)).toMatchObject({ value: '7h 16m', state: 'check' });
    expect(sleepLine(null, guess as never).sub).toMatch(/check/);
    expect(sleepLine(null, null)).toMatchObject({ value: 'Add it', state: 'none' });
  });
});

describe('the weigh-in', () => {
  it('is the latest one, with its day and the change since the one before', () => {
    expect(weightLine(body(r('weight', 173.2, 2), r('weight', 172.4, 0)), NOW)).toEqual({ value: '172.4 lb', sub: 'Today, down 0.8 lb', today: true, none: false });
    expect(weightLine(body(r('weight', 173, 1), r('weight', 172, 9)), NOW)).toMatchObject({ sub: 'Yesterday, up 1 lb', today: false });
    expect(weightLine(body(r('weight', 172, 1), r('weight', 172, 9)), NOW).sub).toBe('Yesterday, no change');
    expect(weightLine(body(r('weight', 172, 8)), NOW).sub).toBe('Dec 20');
    expect(weightLine(body(r('bodyFat', 20, 0)), NOW).none).toBe(true);
  });
});

describe('the other numbers', () => {
  it('are every one with a reading, today’s first, without the weight', () => {
    const list = otherNumbers(
      body(r('weight', 172, 0), r('waist', 34.5, 20), r('bodyFat', 21.8, 0), r('bodyFat', 22.4, 3), r('bloodPressure', 118, 12, { value2: 76 }), r('water', 55.1, 0)),
      NOW,
    );
    expect(list.map((x) => [x.label, x.value, x.today ? 'today' : x.when])).toEqual([
      ['Body fat', '21.8%', 'today'],
      ['Water', '55.1%', 'today'],
      ['Blood pressure', '118/76', 'Dec 16'],
      ['Waist', '34.5 in', 'Dec 8'],
    ]);
    expect(list[1].name).toBe('Body water');
  });

  it('take in someone’s own metric', () => {
    const own = r('custom:grip', 90, 0, { label: 'Grip strength', unit: 'lb' });
    expect(otherNumbers({ v: 1, entries: [own], custom: [{ key: 'custom:grip', label: 'Grip strength', unit: 'lb' }] }, NOW)).toMatchObject([{ label: 'Grip strength', value: '90 lb' }]);
  });
});
