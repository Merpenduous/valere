import { describe, expect, it } from '@jest/globals';

import { buildRulePlan, isValidPlan, mondayOf, nextWeight, SCHEDULES, todaysDay } from '../plan';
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
