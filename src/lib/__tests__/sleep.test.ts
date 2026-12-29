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
const used = (start: number, end: number): ScreenEvent[] => [
  { kind: 'screenOn', time: start - 1000 },
  { kind: 'unlock', time: start },
  { kind: 'screenOff', time: end },
  { kind: 'lock', time: end + 10 },
];

describe('uses', () => {
  it('ignores a screen that lights up for a notification without an unlock', () => {
    const events: ScreenEvent[] = [
      ...used(at(20, 21), at(20, 22)),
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
    const events = [...used(at(20, 20), at(20, 22, 45)), ...used(at(21, 6, 50), at(21, 7, 20))];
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
      ...used(at(20, 21), at(20, 23)),
      ...used(at(21, 3), at(21, 3, 1)),
      ...used(at(21, 7), at(21, 7, 30)),
    ];
    const s = suggestSleep('2026-11-20', events)!;
    expect(s.wakeTime).toBe(at(21, 7));
    expect(s.wakeUps).toBe(1);
  });

  it('moves phone-down past one last quick look', () => {
    const events = [
      ...used(at(20, 21), at(20, 23)),
      ...used(at(20, 23, 10), at(20, 23, 11)),
      ...used(at(21, 7), at(21, 7, 30)),
    ];
    const s = suggestSleep('2026-11-20', events)!;
    expect(s.phoneDown).toBe(at(20, 23, 11));
    expect(s.wakeUps).toBe(0);
  });

  it('gives nothing without a long enough break', () => {
    const events = [...used(at(20, 21), at(21, 1)), ...used(at(21, 2), at(21, 9))];
    expect(suggestSleep('2026-11-20', events)).toBeNull();
    expect(suggestSleep('2026-11-20', [])).toBeNull();
  });

  it('picks the longest break, not an evening nap', () => {
    const events = [
      ...used(at(20, 18, 30), at(20, 19)),
      ...used(at(20, 22, 30), at(20, 23, 30)),
      ...used(at(21, 6), at(21, 6, 30)),
    ];
    const s = suggestSleep('2026-11-20', events)!;
    expect(s.phoneDown).toBe(at(20, 23, 30));
  });
});

describe('first unlock of the morning', () => {
  const evening = used(at(20, 21), at(20, 23));
  /** A one-minute look. */
  const look = (day: number, h: number, m = 0) => used(at(day, h, m), at(day, h, m + 1));
  const night = (...events: ScreenEvent[][]) => suggestSleep('2026-11-20', [evening, ...events].flat());

  it('is the first unlock, not the first long use', () => {
    const s = night(look(21, 6, 30), look(21, 7, 15), used(at(21, 9), at(21, 9, 20)))!;
    expect(s.phoneUp).toBe(at(21, 6, 30));
    expect(s.wakeTime).toBe(at(21, 6, 30));
    expect(s.minutes).toBe(435);
    expect(s.wakeUps).toBe(0);
  });

  it('is found even if every look that morning was short', () => {
    expect(night(look(21, 6, 40), look(21, 12))!.phoneUp).toBe(at(21, 6, 40));
  });

  it('keeps a 3 AM look as a quick check, whatever comes after', () => {
    const s = night(look(21, 3), look(21, 3, 45), look(21, 6, 10), used(at(21, 8), at(21, 8, 30)))!;
    expect(s.phoneUp).toBe(at(21, 6, 10));
    expect(s.wakeUps).toBe(2);
  });

  it('counts a look between 4 and 6 AM when you stay up', () => {
    expect(night(look(21, 5, 15), look(21, 5, 50), used(at(21, 6, 20), at(21, 7)))!.phoneUp).toBe(at(21, 5, 15));
  });

  it('treats a look between 4 and 6 AM as a quick check when you go back to sleep', () => {
    const s = night(look(21, 4, 30), used(at(21, 7), at(21, 7, 30)))!;
    expect(s.phoneUp).toBe(at(21, 7));
    expect(s.wakeUps).toBe(1);
  });

  it('does not end the night at 3:30 AM for a few minutes awake', () => {
    const s = night(used(at(21, 3, 30), at(21, 3, 40)), used(at(21, 7), at(21, 7, 30)))!;
    expect(s.phoneDown).toBe(at(20, 23));
    expect(s.phoneUp).toBe(at(21, 7));
    expect(s.wakeUps).toBe(1);
  });

  it('does not join a late evening to the night before it', () => {
    const s = suggestSleep('2026-11-20', [
      ...used(at(20, 21), at(21, 1, 45)),
      ...used(at(21, 2, 15), at(21, 2, 25)),
      ...used(at(21, 9), at(21, 9, 30)),
    ])!;
    expect(s.phoneDown).toBe(at(21, 2, 25));
  });

  it('lets a late sleeper look at the phone soon after going to bed', () => {
    const s = suggestSleep('2026-11-20', [
      ...used(at(20, 21), at(21, 4, 30)),
      ...look(21, 6, 15),
      ...used(at(21, 11), at(21, 11, 30)),
    ])!;
    expect(s.phoneUp).toBe(at(21, 11));
    expect(s.wakeUps).toBe(1);
  });

  it('ignores a morning notification on a locked phone', () => {
    const lit: ScreenEvent[] = [
      { kind: 'screenOn', time: at(21, 6, 5) },
      { kind: 'screenOff', time: at(21, 6, 6) },
    ];
    const s = night(lit, used(at(21, 7), at(21, 7, 30)))!;
    expect(s.phoneUp).toBe(at(21, 7));
    expect(s.wakeUps).toBe(0);
  });

  it('does not take a lit screen for an unlock on a phone with no lock screen', () => {
    const lit = (a: number, b: number): ScreenEvent[] => [
      { kind: 'screenOn', time: a },
      { kind: 'screenOff', time: b },
    ];
    const s = suggestSleep('2026-11-20', [
      ...lit(at(20, 21), at(20, 23)),
      ...lit(at(21, 6, 5), at(21, 6, 6)),
      ...lit(at(21, 7), at(21, 7, 30)),
    ])!;
    expect(s.phoneUp).toBe(at(21, 7));
  });

  it('sees use when the screen comes back on before the phone has locked', () => {
    // Screen off at 10:00, back on seconds later with no new unlock, then used until 11 PM.
    const s = suggestSleep('2026-11-20', [
      { kind: 'unlock', time: at(20, 21) },
      { kind: 'screenOff', time: at(20, 22) },
      { kind: 'screenOn', time: at(20, 22) + 3000 },
      { kind: 'screenOff', time: at(20, 23) },
      { kind: 'lock', time: at(20, 23) + 5000 },
      ...used(at(21, 6, 30), at(21, 7)),
    ])!;
    expect(s.phoneDown).toBe(at(20, 23));
    expect(s.phoneUp).toBe(at(21, 6, 30));
  });

  it('keeps morning hours right when the clocks change', () => {
    // Nights before clock changes in the US (Mar, Nov) and Australia (Oct, Apr).
    for (const [y, m, d] of [[2026, 2, 7], [2026, 9, 31], [2026, 9, 3], [2026, 3, 4]]) {
      const t = (plus: number, h: number, min = 0) => new Date(y, m, d + plus, h, min).getTime();
      const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const s = suggestSleep(key, [
        ...used(t(0, 21), t(0, 22)),
        ...used(t(1, 3, 30), t(1, 3, 31)),
        ...used(t(1, 6, 5), t(1, 6, 6)),
        ...used(t(1, 9), t(1, 9, 30)),
      ])!;
      expect(s.phoneUp).toBe(t(1, 6, 5));
      expect(s.wakeUps).toBe(1);
    }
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
