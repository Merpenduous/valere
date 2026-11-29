import { describe, expect, it } from '@jest/globals';

import {
  cleanSleep,
  defaultWindow,
  formatDuration,
  nightOf,
  recentNights,
  suggestSleep,
  usesFrom,
  windowStart,
  type ScreenEvent,
  type SleepEntry,
} from '../sleep';

const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();
const use = (start: number, end: number): ScreenEvent[] => [
  { kind: 'screenOn', time: start - 1000 },
  { kind: 'unlock', time: start },
  { kind: 'screenOff', time: end },
  { kind: 'lock', time: end + 10 },
];

describe('uses', () => {
  it('ignores a screen that lights up for a notification without an unlock', () => {
    const events: ScreenEvent[] = [
      ...use(at(20, 21), at(20, 22)),
      { kind: 'screenOn', time: at(21, 2) },
      { kind: 'screenOff', time: at(21, 2, 1) },
    ];
    expect(usesFrom(events, at(20, 18), at(21, 14))).toHaveLength(1);
  });

  it('uses screen on when the phone has no lock screen', () => {
    const events: ScreenEvent[] = [
      { kind: 'screenOn', time: at(20, 21) },
      { kind: 'screenOff', time: at(20, 22) },
    ];
    expect(usesFrom(events, at(20, 18), at(21, 14))).toEqual([{ start: at(20, 21), end: at(20, 22) }]);
  });
});

describe('suggestSleep', () => {
  it('suggests from 15 minutes after the phone goes down until the first morning use', () => {
    const events = [...use(at(20, 20), at(20, 22, 45)), ...use(at(21, 6, 50), at(21, 7, 20))];
    const s = suggestSleep('2026-11-20', events);
    expect(s).not.toBeNull();
    expect(s!.phoneDown).toBe(at(20, 22, 45));
    expect(s!.bedtime).toBe(at(20, 23));
    expect(s!.wakeTime).toBe(at(21, 6, 50));
    expect(s!.minutes).toBe(470);
    expect(s!.wakeUps).toBe(0);
  });

  it('counts a quick time check at 3 AM as a wake-up, not the morning', () => {
    const events = [
      ...use(at(20, 21), at(20, 23)),
      ...use(at(21, 3), at(21, 3, 1)),
      ...use(at(21, 7), at(21, 7, 30)),
    ];
    const s = suggestSleep('2026-11-20', events)!;
    expect(s.wakeTime).toBe(at(21, 7));
    expect(s.wakeUps).toBe(1);
  });

  it('moves phone-down past one last quick look', () => {
    const events = [
      ...use(at(20, 21), at(20, 23)),
      ...use(at(20, 23, 10), at(20, 23, 11)),
      ...use(at(21, 7), at(21, 7, 30)),
    ];
    const s = suggestSleep('2026-11-20', events)!;
    expect(s.phoneDown).toBe(at(20, 23, 11));
    expect(s.wakeUps).toBe(0);
  });

  it('gives nothing without a long enough break', () => {
    const events = [...use(at(20, 21), at(21, 1)), ...use(at(21, 2), at(21, 9))];
    expect(suggestSleep('2026-11-20', events)).toBeNull();
    expect(suggestSleep('2026-11-20', [])).toBeNull();
  });

  it('picks the longest break, not an evening nap', () => {
    const events = [
      ...use(at(20, 18, 30), at(20, 19)),
      ...use(at(20, 22, 30), at(20, 23, 30)),
      ...use(at(21, 6), at(21, 6, 30)),
    ];
    const s = suggestSleep('2026-11-20', events)!;
    expect(s.phoneDown).toBe(at(20, 23, 30));
  });
});

describe('nights', () => {
  it('counts the early morning as the previous night', () => {
    expect(nightOf(at(21, 3))).toBe('2026-11-20');
    expect(nightOf(at(21, 20))).toBe('2026-11-21');
    expect(windowStart('2026-11-20')).toBe(at(20, 18));
  });

  it('lists last night first once it is morning', () => {
    expect(recentNights(at(21, 8), 2)).toEqual(['2026-11-20', '2026-11-19']);
    expect(recentNights(at(21, 2), 1)).toEqual(['2026-11-19']);
  });

  it('defaults to your usual times', () => {
    expect(defaultWindow('2026-11-20', [])).toEqual({ bedtime: at(20, 23), wakeTime: at(21, 7) });
    const e: SleepEntry = { night: '2026-11-18', bedtime: at(18, 22, 30), wakeTime: at(19, 6, 30), minutes: 480, source: 'manual' };
    expect(defaultWindow('2026-11-20', [e])).toEqual({ bedtime: at(20, 22, 30), wakeTime: at(21, 6, 30) });
  });

  it('cleans what gets saved', () => {
    const c = cleanSleep({ night: '2026-11-20', bedtime: at(20, 23), wakeTime: at(21, 7), minutes: 1, source: 'phone', rested: 9 });
    expect(c.minutes).toBe(480);
    expect(c.rested).toBeNull();
    expect(formatDuration(470)).toBe('7h 50m');
  });
});
