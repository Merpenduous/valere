import { describe, expect, it } from '@jest/globals';

import {
  alternativeFor,
  applySchedule,
  buildRulePlan,
  isValidPlan,
  mondayOf,
  moveDays,
  nextWeight,
  replaceExercise,
  SCHEDULES,
  scheduleFor,
  todaysDay,
  withSchedule,
} from '../plan';
import type { OnboardingAnswers } from '../types';

const base: OnboardingAnswers = {
  goals: ['strength'],
  experience: 'new',
  daysPerWeek: 3,
  minutes: 45,
  equipment: 'gym',
  limitations: [],
};

describe('buildRulePlan', () => {
  it('schedules the requested number of days with no more than two in a row', () => {
    for (const n of [2, 3, 4, 5] as const) {
      const plan = buildRulePlan({ ...base, daysPerWeek: n });
      expect(plan.days).toHaveLength(n);
      const dows = plan.days.map((d) => d.dayOfWeek);
      expect(dows).toEqual(SCHEDULES[n]);
      expect(new Set(dows).size).toBe(n);
    }
  });

  it('uses the days the person picked', () => {
    const plan = buildRulePlan({ ...base, daysPerWeek: 3, trainingDays: [5, 1, 3] });
    expect(plan.days.map((d) => d.dayOfWeek)).toEqual([1, 3, 5]);
    expect(plan.days.map((d) => d.id)).toEqual(['day-1', 'day-3', 'day-5']);
  });

  it('falls back to the default spread when the picks do not match the count', () => {
    expect(scheduleFor({ daysPerWeek: 3, trainingDays: [0, 1] })).toEqual(SCHEDULES[3]);
    expect(scheduleFor({ daysPerWeek: 2, trainingDays: [9, 1] })).toEqual(SCHEDULES[2]);
    expect(scheduleFor({ daysPerWeek: 2 })).toEqual(SCHEDULES[2]);
  });

  it('fits exercise count to session length', () => {
    expect(buildRulePlan({ ...base, minutes: 30 }).days[0].exercises).toHaveLength(4);
    expect(buildRulePlan({ ...base, minutes: 45 }).days[0].exercises).toHaveLength(5);
    expect(buildRulePlan({ ...base, minutes: 60 }).days[0].exercises).toHaveLength(6);
  });

  it('alternates full body A and B', () => {
    expect(buildRulePlan(base).days.map((d) => d.title)).toEqual(['Full body A', 'Full body B', 'Full body A']);
  });

  it('swaps out knee-heavy moves when knees are listed', () => {
    const names = buildRulePlan({ ...base, limitations: ['knees'] }).days.flatMap((d) => d.exercises.map((e) => e.name));
    expect(names).toContain('Box goblet squat');
    expect(names).not.toContain('Goblet squat');
    expect(names).not.toContain('Step-up');
  });

  it('never prescribes weights for bodyweight-only training', () => {
    const plan = buildRulePlan({ ...base, equipment: 'bodyweight', minutes: 60 });
    expect(plan.days.flatMap((d) => d.exercises).every((e) => e.startWeightLb === null)).toBe(true);
  });

  it('mentions limitations in the rationale and produces a valid plan', () => {
    const plan = buildRulePlan({ ...base, limitations: ['back'] });
    expect(plan.rationale).toMatch(/back/);
    expect(plan.source).toBe('rules');
    expect(isValidPlan(plan)).toBe(true);
  });
});

describe('isValidPlan', () => {
  it('rejects malformed AI output', () => {
    expect(isValidPlan(null)).toBe(false);
    expect(isValidPlan({ rationale: 'x', days: [] })).toBe(false);
    expect(isValidPlan({ rationale: 'x', days: [{ title: 'A', dayOfWeek: 9, exercises: [{ name: 'x', sets: 1, reps: 1 }] }] })).toBe(false);
    expect(isValidPlan({ rationale: 'x', days: [{ title: 'A', dayOfWeek: 0, exercises: [{ name: 'x', sets: 0, reps: 1 }] }] })).toBe(false);
  });
});

describe('nextWeight', () => {
  it('adds, keeps or drops a step based on effort', () => {
    expect(nextWeight(20, 'easy')).toBe(25);
    expect(nextWeight(20, 'right')).toBe(20);
    expect(nextWeight(20, 'hard')).toBe(15);
    expect(nextWeight(2.5, 'hard')).toBe(0);
    expect(nextWeight(null, 'easy')).toBeNull();
  });
});

describe('dates', () => {
  it('finds the Monday of a week', () => {
    expect(mondayOf(new Date(2026, 10, 28))).toBe('2026-11-23'); // Saturday
    expect(mondayOf(new Date(2026, 10, 23))).toBe('2026-11-23'); // Monday
    expect(mondayOf(new Date(2026, 10, 29))).toBe('2026-11-23'); // Sunday
  });

  it('picks today or the next training day', () => {
    const plan = buildRulePlan(base); // Mon, Wed, Fri
    expect(todaysDay(plan, new Date(2026, 10, 23))).toMatchObject({ isToday: true, day: { dayOfWeek: 0 } });
    expect(todaysDay(plan, new Date(2026, 10, 24))).toMatchObject({ isToday: false, day: { dayOfWeek: 2 } });
    expect(todaysDay(plan, new Date(2026, 10, 28))).toMatchObject({ isToday: false, day: { dayOfWeek: 0 } });
  });
});

describe('applySchedule', () => {
  it('moves AI sessions onto the chosen days in order', () => {
    const ai = { ...buildRulePlan(base), source: 'ai' as const };
    const moved = applySchedule(ai, { ...base, trainingDays: [1, 3, 5] });
    expect(moved.days.map((d) => d.dayOfWeek)).toEqual([1, 3, 5]);
    expect(moved.days.map((d) => d.title)).toEqual(ai.days.map((d) => d.title));
  });

  it('leaves the plan alone when no days were picked or counts differ', () => {
    const plan = buildRulePlan(base);
    expect(applySchedule(plan, base)).toBe(plan);
    expect(applySchedule(plan, { ...base, daysPerWeek: 4, trainingDays: [0, 1, 2, 3] })).toBe(plan);
  });
});

describe('alternativeFor', () => {
  const plank = { name: 'Plank', sets: 3, reps: 30, timed: true, startWeightLb: null, cue: '' };
  const day = { id: 'day-0', dayOfWeek: 0, title: 'A', exercises: [plank] };

  it('suggests a similar move and keeps the set count', () => {
    const next = alternativeFor(plank, day, { equipment: 'gym', limitations: [] });
    expect(next?.name).toBe('Dead bug');
    expect(next?.sets).toBe(3);
    expect(next?.timed).toBeUndefined();
  });

  it('cycles back after the last option', () => {
    const deadBug = alternativeFor(plank, day, { equipment: 'bodyweight', limitations: [] })!;
    const back = alternativeFor(deadBug, { ...day, exercises: [deadBug] }, { equipment: 'bodyweight', limitations: [] });
    expect(back?.name).toBe('Plank');
  });

  it('skips moves already in the session and moves that hit a listed limitation', () => {
    const squat = { name: 'Box goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' };
    const d = { ...day, exercises: [squat] };
    const next = alternativeFor(squat, d, { equipment: 'gym', limitations: ['knees'] });
    expect(next?.name).not.toMatch(/^(Goblet squat|Bodyweight squat)$/);
    expect(next).not.toBeNull();
  });

  it('borrows from simpler equipment when the slot has only one option', () => {
    const row = { name: 'One-arm dumbbell row', sets: 3, reps: 10, startWeightLb: 15, cue: '' };
    const next = alternativeFor(row, { ...day, exercises: [row] }, { equipment: 'dumbbells', limitations: [] });
    expect(next?.name).toBe('Towel row');
  });

  it('guesses the pattern for AI-named moves and returns null when it cannot', () => {
    const ai = { name: 'Kettlebell front squat', sets: 3, reps: 8, startWeightLb: 25, cue: '' };
    expect(alternativeFor(ai, { ...day, exercises: [ai] }, { equipment: 'gym', limitations: [] })?.name).toBe('Goblet squat');
    const odd = { name: 'Sled push', sets: 3, reps: 8, startWeightLb: 50, cue: '' };
    expect(alternativeFor(odd, { ...day, exercises: [odd] }, { equipment: 'gym', limitations: [] })).toBeNull();
  });

  it('replaces only the chosen exercise', () => {
    const plan = buildRulePlan(base);
    const swapped = replaceExercise(plan, plan.days[0].id, 0, plank);
    expect(swapped.days[0].exercises[0]).toBe(plank);
    expect(swapped.days[0].exercises.slice(1)).toEqual(plan.days[0].exercises.slice(1));
    expect(swapped.days[1]).toBe(plan.days[1]);
  });
});

describe('blackout days', () => {
  it('keeps the default spread when no default day is blacked out', () => {
    expect(scheduleFor({ daysPerWeek: 3, blackoutDays: [5, 6] })).toEqual(SCHEDULES[3]);
  });

  it('never schedules a blacked-out day', () => {
    for (const n of [2, 3, 4, 5] as const) {
      const days = scheduleFor({ daysPerWeek: n, blackoutDays: [0, 2] });
      expect(days).toHaveLength(n);
      expect(days.some((d) => d === 0 || d === 2)).toBe(false);
    }
  });

  it('keeps the other picks and fills in for a blacked-out one', () => {
    const days = scheduleFor({ daysPerWeek: 3, trainingDays: [0, 2, 4], blackoutDays: [4] });
    expect(days).toHaveLength(3);
    expect(days).toEqual(expect.arrayContaining([0, 2]));
    expect(days).not.toContain(4);
  });

  it('trains fewer days when too few are open', () => {
    expect(scheduleFor({ daysPerWeek: 5, blackoutDays: [0, 1, 2, 3] })).toEqual([4, 5, 6]);
  });

  it('builds rule plans without blacked-out days', () => {
    const plan = buildRulePlan(withSchedule({ ...base, blackoutDays: [0, 2, 4] }));
    expect(plan.days).toHaveLength(3);
    expect(plan.days.some((d) => [0, 2, 4].includes(d.dayOfWeek))).toBe(false);
  });

  it('moves AI days off blacked-out days', () => {
    const ai = { ...buildRulePlan(base), source: 'ai' as const };
    const moved = applySchedule(ai, withSchedule({ ...base, blackoutDays: [0] }));
    expect(moved.days.map((d) => d.dayOfWeek)).not.toContain(0);
    expect(moved.days).toHaveLength(3);
  });
});

describe('moveDays', () => {
  it('puts the same workouts on new days in order', () => {
    const plan = buildRulePlan(base);
    const moved = moveDays(plan, [5, 1, 3]);
    expect(moved.days.map((d) => d.id)).toEqual(['day-1', 'day-3', 'day-5']);
    expect(moved.days.map((d) => d.exercises)).toEqual(plan.days.map((d) => d.exercises));
  });

  it('leaves the plan alone when the count differs', () => {
    const plan = buildRulePlan(base);
    expect(moveDays(plan, [1, 2])).toBe(plan);
  });
});
