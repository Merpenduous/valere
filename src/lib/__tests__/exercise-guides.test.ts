import { describe, expect, it } from '@jest/globals';

import { cardioGuideFor, guideFor, hasWrittenGuide, normalizeWords } from '../exercise-guides';
import { buildRulePlan } from '../plan';
import type { Equipment, Limitation, OnboardingAnswers } from '../types';

const base: OnboardingAnswers = {
  goals: ['health'],
  experience: 'new',
  daysPerWeek: 3,
  minutes: 60,
  equipment: 'gym',
  limitations: [],
};

describe('guideFor', () => {
  it('has a written guide for every move the starter plans can pick', () => {
    const limits: Limitation[][] = [[], ['knees'], ['back'], ['shoulders'], ['knees', 'back', 'shoulders']];
    const names = new Set<string>();
    for (const equipment of ['gym', 'dumbbells', 'bodyweight'] as Equipment[]) {
      for (const limitations of limits) {
        for (const daysPerWeek of [2, 3, 4, 5] as const) {
          const plan = buildRulePlan({ ...base, equipment, limitations, daysPerWeek }, new Date('2026-11-30T12:00:00'));
          plan.days.forEach((d) => d.exercises.forEach((e) => names.add(e.name)));
        }
      }
    }
    expect(names.size).toBeGreaterThan(10);
    for (const name of names) expect([name, hasWrittenGuide(name)]).toEqual([name, true]);
  });

  it('picks the most specific guide', () => {
    expect(guideFor('Leg curl').steps.join(' ')).toMatch(/heels toward your glutes/);
    expect(guideFor('Dumbbell curl').steps.join(' ')).toMatch(/toward your shoulders/);
    expect(guideFor('Box goblet squat').steps.join(' ')).toMatch(/touch the seat/);
    expect(guideFor('Single-leg press').steps.join(' ')).toMatch(/platform/);
    expect(guideFor('Dumbbell Romanian deadlift').steps.join(' ')).toMatch(/hips straight back/);
  });

  it('matches spelling variants', () => {
    expect(normalizeWords('Push-Ups')).toEqual(['pushup']);
    expect(hasWrittenGuide('Assisted pull ups')).toBe(true);
    expect(hasWrittenGuide('DB lateral raises')).toBe(true);
    expect(hasWrittenGuide('Seated calf raises')).toBe(true);
  });

  it('keeps the plan name and puts Val’s cue first', () => {
    const g = guideFor('Goblet squat', 'Chest up.');
    expect(g.title).toBe('Goblet squat');
    expect(g.tips[0]).toBe('Chest up.');
    expect(g.steps.length).toBeGreaterThanOrEqual(4);
  });

  it('falls back to general steps for unknown moves', () => {
    const g = guideFor('Glute kickback machine', 'Hips square.');
    expect(g.general).toBe(true);
    expect(g.gear).toBe('The machine');
    expect(g.tips[0]).toBe('Hips square.');
    expect(guideFor('Zercher thing').general).toBe(true);
  });
});

describe('cardioGuideFor', () => {
  it('uses the plan’s name and the machine’s steps', () => {
    const g = cardioGuideFor('treadmill', 'Incline walk', 'Talk pace.');
    expect(g.title).toBe('Incline walk');
    expect(g.steps[0]).toMatch(/safety key/);
    expect(g.tips[0]).toBe('Talk pace.');
    expect(cardioGuideFor('nope').title).toBe('Your cardio of choice');
  });
});
