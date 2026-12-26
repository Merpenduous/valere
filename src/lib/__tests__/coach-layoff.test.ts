import { describe, expect, test } from '@jest/globals';

import { LAYOFF_DAYS, LONG_LAYOFF_DAYS, suggestLoad } from '../coach';
import type { Effort, WorkoutSession } from '../types';

// Back after a break: Val starts a lift lighter and builds back up.
const now = new Date(2026, 9, 5, 9);
const daysAgo = (n: number) => new Date(2026, 9, 5 - n, 9);

const session = (at: Date, exercise: string, weightLb: number | null, reps: number, effort: Effort = 'right'): WorkoutSession => ({
  id: `s-${at.getTime()}`,
  userId: 'u',
  loggedBy: 'u',
  planDayId: 'day-0',
  title: 'Full body',
  startedAt: at.toISOString(),
  finishedAt: new Date(at.getTime() + 40 * 60000).toISOString(),
  sets: [0, 1, 2].map((setIndex) => ({ exercise, setIndex, weightLb, reps, effort })),
});
const plan = { startWeightLb: 50, reps: 10 };

describe('weights after a break', () => {
  test('a week away changes nothing', () => {
    const s = suggestLoad([session(daysAgo(7), 'Lat pulldown', 100, 10)], 'Lat pulldown', plan, null, now);
    expect(s.weightLb).toBeGreaterThanOrEqual(100);
    expect(s.change).not.toBe('deload');
  });

  test('two weeks away starts about a tenth lighter', () => {
    const s = suggestLoad([session(daysAgo(LAYOFF_DAYS), 'Lat pulldown', 100, 10)], 'Lat pulldown', plan, null, now);
    expect(s.weightLb).toBe(90);
    expect(s.change).toBe('deload');
    expect(s.reps).toBe(10);
    expect(s.reason).toBe('Last time: 100 lb, about 2 weeks ago. After a break, start at 90 lb today and build back up.');
  });

  test('eight weeks away starts about a fifth lighter', () => {
    const s = suggestLoad([session(daysAgo(LONG_LAYOFF_DAYS), 'Lat pulldown', 100, 10)], 'Lat pulldown', plan, null, now);
    expect(s.weightLb).toBe(80);
    expect(s.reason).toMatch(/about 8 weeks ago/);
  });

  test('a long break is said in months', () => {
    const s = suggestLoad([session(daysAgo(90), 'Lat pulldown', 100, 10)], 'Lat pulldown', plan, null, now);
    expect(s.weightLb).toBe(80);
    expect(s.reason).toMatch(/about 3 months ago/);
  });

  test('an easy last workout does not outvote the break', () => {
    const s = suggestLoad([session(daysAgo(21), 'Lat pulldown', 100, 10, 'easy')], 'Lat pulldown', plan, null, now);
    expect(s.weightLb).toBe(90);
  });

  test('light weights round to a plate that exists, and never go up', () => {
    const s = suggestLoad([session(daysAgo(21), 'Dumbbell lateral raise', 5, 12)], 'Dumbbell lateral raise', { startWeightLb: 5, reps: 12 }, null, now);
    expect(s.weightLb).toBeLessThanOrEqual(5);
    expect(s.weightLb).toBeGreaterThanOrEqual(2.5);
  });

  test('a lift done last week is not eased because another one was not', () => {
    const history = [session(daysAgo(30), 'Lat pulldown', 100, 10), session(daysAgo(5), 'Goblet squat', 30, 10)];
    expect(suggestLoad(history, 'Lat pulldown', plan, null, now).weightLb).toBe(90);
    expect(suggestLoad(history, 'Goblet squat', { startWeightLb: 20, reps: 10 }, null, now).weightLb).toBeGreaterThanOrEqual(30);
  });

  test('bodyweight moves carry on from where they were', () => {
    const s = suggestLoad([session(daysAgo(30), 'Incline push-up', null, 10)], 'Incline push-up', { startWeightLb: null, reps: 10 }, null, now);
    expect(s.weightLb).toBeNull();
    expect(s.reps).toBeGreaterThanOrEqual(10);
  });
});
