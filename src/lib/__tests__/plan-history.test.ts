import { describe, expect, it } from '@jest/globals';

import { planHistory } from '../plan-history';
import type { LoggedSet, PlanDay, WorkoutSession } from '../types';

// Wednesday 9 December 2026. Six weeks back starts Monday 2 November.
const now = new Date(2026, 11, 9, 18);
const set = (exercise: string, weightLb: number | null, reps: number, effort: LoggedSet['effort'] = null): LoggedSet => ({ exercise, setIndex: 0, weightLb, reps, effort });
let n = 0;
const did = (month: number, date: number, sets: LoggedSet[], more: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: `s${n++}`,
  userId: 'u',
  loggedBy: 'u',
  planDayId: 'day-0',
  title: 'Full body',
  startedAt: new Date(2026, month - 1, date, 9).toISOString(),
  finishedAt: new Date(2026, month - 1, date, 10).toISOString(),
  sets,
  ...more,
});
const day = (...names: string[]): PlanDay => ({ id: 'day-0', dayOfWeek: 0, title: 'A', exercises: names.map((name) => ({ name, sets: 3, reps: 10, startWeightLb: 20, cue: '' })) });

describe('the history sent with a request for a plan', () => {
  it('is the last weight, reps and effort of each move, and how often it was done', () => {
    const h = planHistory(
      [
        did(12, 7, [set('Goblet squat', 20, 12), set('Goblet squat', 25, 8, 'hard'), set('Goblet squat', 25, 9, 'hard'), set('Plank', null, 40, 'right')]),
        did(11, 30, [set('goblet squats', 20, 10, 'easy'), set('Plank', null, 30)]),
        did(11, 16, [set('Push-up', null, 8)]),
      ],
      null,
      now,
    );
    expect(h).toEqual({
      moves: [
        { name: 'Goblet squat', weightLb: 25, reps: 9, timed: false, effort: 'hard', times: 2 },
        { name: 'Plank', weightLb: null, reps: 40, timed: true, effort: 'right', times: 2 },
        { name: 'Push-up', weightLb: null, reps: 8, timed: false, effort: null, times: 1 },
      ],
      workoutsPerWeek: [1, 0, 1, 1],
      swappedAway: [],
    });
  });

  it('is nothing without a finished workout with sets in the last six weeks', () => {
    expect(planHistory([], null, now)).toBeNull();
    expect(planHistory([did(10, 30, [set('Plank', null, 30)])], null, now)).toBeNull();
    expect(planHistory([did(12, 7, [set('Plank', null, 30)], { finishedAt: null })], null, now)).toBeNull();
    expect(planHistory([did(12, 7, [], { cardio: [{ machine: 'bike', durationSec: 600 }] })], null, now)).toBeNull();
    expect(planHistory([did(12, 7, [set('🏋️', 20, 5)])], null, now)).toBeNull();
  });

  it('names moves they keep trading for another of the same kind', () => {
    const plan = { days: [day('Split squat', 'Plank')] };
    const h = planHistory(
      [
        did(11, 16, [set('Split squat', null, 8), set('Plank', null, 30)]),
        did(11, 23, [set('Step-up', 10, 8), set('Plank', null, 30)]),
        did(11, 30, [set('Step-up', 10, 8), set('Plank', null, 30)]),
        // Left out, with nothing in its place: not a swap. Neither is the short version.
        did(12, 2, [set('Plank', null, 30)]),
        did(12, 7, [set('Step-up', 10, 8)], { short: true }),
      ],
      plan,
      now,
    );
    expect(h?.swappedAway).toEqual([{ name: 'Split squat', times: 2 }]);
    // Put in the plan later: the workouts before it never had it to swap.
    const later = planHistory([did(11, 23, [set('Step-up', 10, 8)]), did(11, 30, [set('Step-up', 10, 8)]), did(12, 7, [set('Split squat', null, 8)])], plan, now);
    expect(later?.swappedAway).toEqual([]);
    // A new plan, or the same one on other days, can have another workout under the same day.
    const before = [did(11, 16, [set('Split squat', null, 8)]), did(11, 23, [set('Step-up', 10, 8)]), did(11, 30, [set('Step-up', 10, 8)])];
    expect(planHistory(before, plan, now)?.swappedAway).toEqual([{ name: 'Split squat', times: 2 }]);
    const start = new Date(2026, 11, 1).toISOString();
    expect(planHistory(before, { ...plan, startedOn: start }, now)?.swappedAway).toEqual([]);
    expect(planHistory(before, { ...plan, daysSetOn: start }, now)?.swappedAway).toEqual([]);
  });

  it('stays small and has no dates, ids or notes in it', () => {
    const many = Array.from({ length: 50 }, (_, i) => set(`Move ${i}`, 20, 10));
    const h = planHistory([did(12, 7, many)], null, now)!;
    expect(h.moves).toHaveLength(30);
    expect(JSON.stringify(h)).not.toMatch(/2026|"s\d+"|day-0|startedAt|userId/);
    expect(JSON.stringify(h).length).toBeLessThan(4000);
  });
});
