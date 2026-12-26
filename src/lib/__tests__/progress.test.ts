import { describe, expect, it } from '@jest/globals';

import {
  computeStats,
  lastSetsFor,
  nextMilestone,
  personalRecords,
  recentWeeks,
  recentWeeksLabel,
  suggestWeight,
  weeklyTopWeight,
} from '../progress';
import type { LoggedSet, WorkoutSession } from '../types';

function session(date: string, sets: Partial<LoggedSet>[], finished = true): WorkoutSession {
  return {
    id: date,
    userId: 'u',
    loggedBy: 'u',
    planDayId: 'day-0',
    title: 'Full body A',
    startedAt: new Date(date).toISOString(),
    finishedAt: finished ? new Date(date).toISOString() : null,
    sets: sets.map((s, i) => ({ exercise: 'Goblet squat', setIndex: i, weightLb: 20, reps: 10, ...s })),
  };
}

const now = new Date('2026-11-27T12:00:00'); // Friday

describe('recentWeeks', () => {
  const on = (...dates: string[]) => dates.map((d) => session(`${d}T10:00:00`, [{}]));
  const label = (dates: string[], at: Date) => recentWeeksLabel(recentWeeks(on(...dates), at)!);
  const monday = new Date(2026, 10, 23, 7, 0); // Monday morning, nothing done yet this week

  it('keeps the other weeks when one is missed', () => {
    // Oct 26, Nov 2, (Nov 9 missed), Nov 16, Nov 24
    const s = ['2026-10-26', '2026-11-02', '2026-11-16', '2026-11-24'];
    expect(recentWeeks(on(...s), now)).toMatchObject({ trained: 3, of: 4, first: false, thisWeek: true });
    expect(label(s, now)).toBe('3 of your last 4 weeks');
  });

  it('never counts a week that has only just started against you', () => {
    const s = ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16'];
    expect(recentWeeks(on(...s), monday)).toMatchObject({ trained: 4, of: 4, thisWeek: false });
    // Sunday night of a week with nothing in it still says the same.
    expect(label(s, new Date(2026, 10, 29, 23, 0))).toBe('4 of your last 4 weeks');
    // Once the week is over and was missed, one drops off and three stay.
    expect(label(s, new Date(2026, 10, 30, 7, 0))).toBe('3 of your last 4 weeks');
  });

  it('counts from the first workout for someone in their first weeks', () => {
    expect(label(['2026-11-24'], now)).toBe('Your first week');
    expect(label(['2026-11-18'], monday)).toBe('Your first week');
    expect(label(['2026-11-18', '2026-11-24'], now)).toBe('2 of your first 2 weeks');
    expect(label(['2026-11-11', '2026-11-24'], now)).toBe('2 of your first 3 weeks');
    // The fourth week on, it is simply the last four.
    expect(label(['2026-11-04', '2026-11-24'], now)).toBe('2 of your last 4 weeks');
  });

  it('counts a week once however many workouts it has, and a short one like any other', () => {
    const s = on('2026-11-16', '2026-11-17', '2026-11-18');
    expect(recentWeeks(s, now)).toMatchObject({ trained: 1, of: 1 });
    const short = [{ ...on('2026-11-24')[0], short: true }];
    expect(recentWeeks([...s, ...short], now)).toMatchObject({ trained: 2, of: 2, thisWeek: true });
  });

  it('looks ahead after a long time away', () => {
    const r = recentWeeks(on('2026-03-02', '2026-03-09'), now)!;
    expect(r).toMatchObject({ trained: 0, of: 4 });
    expect(recentWeeksLabel(r)).toBe('Ready when you are');
  });

  it('ignores unfinished, undated and future workouts', () => {
    expect(recentWeeks([], now)).toBeNull();
    expect(recentWeeks([session('2026-11-24T10:00:00', [{}], false)], now)).toBeNull();
    expect(recentWeeks([{ ...on('2026-11-24')[0], startedAt: 'nonsense' }], now)).toBeNull();
    expect(recentWeeks(on('2026-12-09'), now)).toBeNull();
  });

  it('lists the window oldest first, across the new year and the clocks changing', () => {
    expect(recentWeeks(on('2026-12-14', '2026-12-28'), new Date(2027, 0, 6, 9, 0))!.weeks).toEqual([
      { weekStart: '2026-12-14', trained: true },
      { weekStart: '2026-12-21', trained: false },
      { weekStart: '2026-12-28', trained: true },
    ]);
    expect(recentWeeks(on('2026-10-19'), new Date(2026, 10, 11, 0, 30))!.weeks.map((w) => w.weekStart)).toEqual(['2026-10-19', '2026-10-26', '2026-11-02']);
  });
});

describe('nextMilestone', () => {
  it('goes up the list, then every 50', () => {
    expect(nextMilestone(0)).toEqual({ next: 1, previous: 0 });
    expect(nextMilestone(1)).toEqual({ next: 5, previous: 1 });
    expect(nextMilestone(24)).toEqual({ next: 25, previous: 12 });
    expect(nextMilestone(100)).toEqual({ next: 150, previous: 100 });
    // It stays put while you work toward it.
    expect(nextMilestone(101)).toEqual({ next: 150, previous: 100 });
    expect(nextMilestone(150)).toEqual({ next: 200, previous: 150 });
  });
});

describe('records and charts', () => {
  const s = [
    session('2026-11-09T10:00:00', [{ weightLb: 15 }, { weightLb: 15 }]),
    session('2026-11-16T10:00:00', [{ weightLb: 20, reps: 8 }, { weightLb: 20, reps: 10 }]),
    session('2026-11-24T10:00:00', [{ exercise: 'Plank', weightLb: null, reps: 45 }]),
  ];

  it('keeps the heaviest set, then most reps', () => {
    const prs = personalRecords(s);
    expect(prs.find((p) => p.exercise === 'Goblet squat')).toMatchObject({ weightLb: 20, reps: 10 });
    expect(prs.find((p) => p.exercise === 'Plank')).toMatchObject({ weightLb: null, reps: 45 });
  });

  it('charts top weight per week in order', () => {
    expect(weeklyTopWeight(s, 'Goblet squat')).toEqual([
      { weekStart: '2026-11-09', value: 15 },
      { weekStart: '2026-11-16', value: 20 },
    ]);
  });

  it('summarizes stats', () => {
    const stats = computeStats(s, now);
    expect(stats.workouts).toBe(3);
    expect(stats.recent).toMatchObject({ trained: 3, of: 3, first: true });
  });
});

describe('suggestWeight', () => {
  it('uses the plan start weight the first time', () => {
    expect(suggestWeight([], 'Goblet squat', 20)).toMatchObject({ weightLb: 20 });
    expect(suggestWeight([], 'Plank', null)).toMatchObject({ weightLb: null });
  });

  it('progresses from the last session and how it felt', () => {
    const easy = [session('2026-11-16T10:00:00', [{ weightLb: 20 }, { weightLb: 20, effort: 'easy' }])];
    expect(suggestWeight(easy, 'Goblet squat', 15)).toMatchObject({ weightLb: 25 });
    const hard = [session('2026-11-16T10:00:00', [{ weightLb: 20, effort: 'hard' }])];
    expect(suggestWeight(hard, 'Goblet squat', 15)).toMatchObject({ weightLb: 15 });
    const right = [session('2026-11-16T10:00:00', [{ weightLb: 20 }])];
    expect(suggestWeight(right, 'Goblet squat', 15).weightLb).toBe(20);
  });

  it('uses the most recent session only', () => {
    const s = [session('2026-11-09T10:00:00', [{ weightLb: 40 }]), session('2026-11-16T10:00:00', [{ weightLb: 20 }])];
    expect(lastSetsFor(s, 'Goblet squat')[0].weightLb).toBe(20);
  });
});
