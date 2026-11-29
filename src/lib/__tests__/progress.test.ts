import { describe, expect, it } from '@jest/globals';

import { computeStats, lastSetsFor, personalRecords, streakWeeks, suggestWeight, weeklyTopWeight } from '../progress';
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

describe('streakWeeks', () => {
  it('counts consecutive weeks and tolerates no workout yet this week', () => {
    const s = [session('2026-11-09T10:00:00', [{}]), session('2026-11-16T10:00:00', [{}])];
    expect(streakWeeks(s, now)).toBe(2);
    expect(streakWeeks([...s, session('2026-11-24T10:00:00', [{}])], now)).toBe(3);
  });

  it('breaks on a missed week and ignores unfinished sessions', () => {
    const s = [session('2026-11-02T10:00:00', [{}]), session('2026-11-16T10:00:00', [{}])];
    expect(streakWeeks(s, now)).toBe(1);
    expect(streakWeeks([session('2026-11-24T10:00:00', [{}], false)], now)).toBe(0);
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
    expect(stats.streakWeeks).toBe(3);
    // This week only has a bodyweight plank, so volume is down 100% from last week.
    expect(stats.volumeChangePct).toBe(-100);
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
