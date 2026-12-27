import { describe, expect, it } from '@jest/globals';

import {
  answersFrom,
  badBirthYear,
  canMoveOn,
  chooseDayCount,
  daysNeeded,
  firstWorkout,
  nextStep,
  planBasis,
  previousStep,
  setsLabel,
  startDraft,
  stepProgress,
  STEPS,
  toggleGoal,
  toggleLimit,
  toggleTrainingDay,
} from '../onboarding-steps';
import { buildRulePlan } from '../plan';
import type { OnboardingAnswers, PlanDay, RunnerProfile, ScannedEquipment } from '../types';

const fresh = startDraft('');
const runner: RunnerProfile = { goal: '5k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-11-02', step: 3, stepWeek: '2026-11-23' };
const scanned: ScannedEquipment[] = [{ id: 'm1', name: 'Leg press', kind: 'machine', exercises: [], scannedAt: '2026-11-01T10:00:00Z' }];
const saved: OnboardingAnswers = {
  goals: ['health'],
  goalNote: 'Keep up with my kids',
  experience: 'returning',
  birthYear: 1980,
  daysPerWeek: 4,
  trainingDays: [0, 1, 3, 5],
  blackoutDays: [6],
  minutes: 60,
  equipment: 'dumbbells',
  limitations: ['back'],
  scannedEquipment: scanned,
  runner,
};

describe('steps', () => {
  it('goes forward and back through every step', () => {
    let forward = 1;
    for (let s = nextStep('goals'); s; s = nextStep(s)) forward++;
    expect(forward).toBe(STEPS.length);
    expect(previousStep('goals')).toBeNull();
    expect(nextStep('name')).toBeNull();
    for (const s of STEPS) {
      const next = nextStep(s);
      if (next) expect(previousStep(next)).toBe(s);
    }
    expect(stepProgress('goals')).toMatchObject({ number: 1, of: 7 });
    expect(stepProgress('name')).toEqual({ number: 7, of: 7, value: 1 });
  });

  it('starts with an answer on every step but the goal', () => {
    expect(STEPS.filter((s) => !canMoveOn(s, fresh, []))).toEqual(['goals']);
    expect(canMoveOn('goals', { ...fresh, goals: ['strength'] }, [])).toBe(true);
    expect(canMoveOn('goals', { ...fresh, goalNote: 'Lift my suitcase' }, [])).toBe(true);
    expect(canMoveOn('goals', { ...fresh, goalNote: '   ' }, [])).toBe(false);
  });

  it('holds on the days until enough are picked, and on a year that is not one', () => {
    expect(canMoveOn('days', { ...fresh, trainingDays: [0, 2] }, [])).toBe(false);
    expect(canMoveOn('name', { ...fresh, birthYear: '198' }, [])).toBe(false);
    expect(badBirthYear('')).toBe(false);
    expect(badBirthYear('1985')).toBe(false);
    expect(badBirthYear('1805')).toBe(true);
  });
});

describe('startDraft', () => {
  it('keeps the usual defaults for someone new', () => {
    expect(startDraft('Sam')).toEqual({
      goals: [],
      goalNote: '',
      experience: 'new',
      equipment: 'gym',
      daysPerWeek: 3,
      trainingDays: [0, 2, 4],
      minutes: 45,
      limitations: [],
      name: 'Sam',
      birthYear: '',
      running: false,
    });
  });

  it('fills in the last answers when setting up again, off any blacked-out day', () => {
    const d = startDraft('Sam', { ...saved, blackoutDays: [0] });
    expect(d).toMatchObject({ goals: ['health'], goalNote: 'Keep up with my kids', experience: 'returning', birthYear: '1980', daysPerWeek: 4, minutes: 60, limitations: ['back'] });
    expect(d.trainingDays).toHaveLength(4);
    expect(d.trainingDays).not.toContain(0);
    expect(canMoveOn('days', d, [0])).toBe(true);
  });
});

describe('taps', () => {
  it('keeps the two latest goals', () => {
    expect(toggleGoal(['strength'], 'health')).toEqual(['strength', 'health']);
    expect(toggleGoal(['strength', 'health'], 'event')).toEqual(['health', 'event']);
    expect(toggleGoal(['strength', 'health'], 'strength')).toEqual(['health']);
  });

  it('picks sore spots on and off', () => {
    expect(toggleLimit(['knees'], 'back')).toEqual(['knees', 'back']);
    expect(toggleLimit(['knees', 'back'], 'knees')).toEqual(['back']);
  });

  it('spreads a new day count, and leaves picks alone when the count is tapped again', () => {
    expect(chooseDayCount(fresh, 2, []).trainingDays).toEqual([0, 3]);
    const own = { ...fresh, trainingDays: [1, 3, 5] };
    expect(chooseDayCount(own, 3, [])).toBe(own);
    expect(chooseDayCount(fresh, 5, [0, 1, 2, 3]).trainingDays).toEqual([4, 5, 6]);
  });

  it('swaps the oldest pick for a new day', () => {
    expect(toggleTrainingDay(fresh, 5, []).trainingDays).toEqual([2, 4, 5]);
    expect(toggleTrainingDay(fresh, 2, []).trainingDays).toEqual([0, 4]);
    expect(toggleTrainingDay(fresh, 6, [6])).toBe(fresh);
    expect(daysNeeded(5, [0, 1, 2, 3])).toBe(3);
  });
});

describe('answersFrom', () => {
  it('saves a new person’s answers with the days in order and nothing made up', () => {
    const a = answersFrom({ ...fresh, goals: ['strength'], goalNote: '  ', trainingDays: [4, 0, 2] });
    expect(a).toEqual({ goals: ['strength'], experience: 'new', birthYear: null, daysPerWeek: 3, trainingDays: [0, 2, 4], minutes: 45, equipment: 'gym', limitations: [] });
  });

  it('carries over what setup does not ask about', () => {
    const a = answersFrom({ ...startDraft('Sam', saved), experience: 'tried' }, saved);
    expect(a).toEqual({ ...saved, experience: 'tried' });
    expect(a.scannedEquipment).toBe(scanned);
    expect(a.runner).toBe(runner);
  });

  it('drops an old reason that was cleared', () => {
    expect(answersFrom({ ...startDraft('Sam', saved), goalNote: '' }, saved)).not.toHaveProperty('goalNote');
  });
});

describe('building and after', () => {
  it('says what the plan is built around', () => {
    expect(planBasis(answersFrom({ ...fresh, limitations: ['knees', 'back'] }))).toEqual([
      '3 days a week: Monday, Wednesday and Friday',
      'About 45 minutes each, at a gym',
      'Going easy on your knees and back',
    ]);
    expect(planBasis(saved)).toContain('Your runs, placed around your lifting days');
  });

  const plan = buildRulePlan(answersFrom(fresh), new Date(2026, 10, 23));

  it('finds the first workout today, tomorrow, later this week or next week', () => {
    // Monday Nov 23, 2026 is the first of Monday, Wednesday and Friday.
    expect(firstWorkout(plan, new Date(2026, 10, 23, 20, 0))).toMatchObject({ when: 'Today', day: { dayOfWeek: 0 } });
    expect(firstWorkout(plan, new Date(2026, 10, 24, 9, 0))).toMatchObject({ when: 'Tomorrow', day: { dayOfWeek: 2 } });
    expect(firstWorkout(plan, new Date(2026, 10, 28, 9, 0))).toMatchObject({ when: 'Monday', day: { dayOfWeek: 0 } });
    expect(firstWorkout(plan, new Date(2026, 10, 29, 9, 0))).toMatchObject({ when: 'Tomorrow', day: { dayOfWeek: 0 } });
    expect(firstWorkout({ days: [] }, new Date(2026, 10, 23))).toBeNull();
  });

  it('shows a lifting day before a day that is only a run', () => {
    const run: PlanDay = {
      id: 'day-1',
      dayOfWeek: 1,
      title: 'Easy run',
      exercises: [],
      cardio: [{ machine: 'outdoor', name: 'Easy run', minutes: 25, inclinePct: null, cue: '', run: { kind: 'easy', blocks: [], week: 1, of: 8 } }],
    };
    const tuesday = new Date(2026, 10, 24, 9, 0);
    expect(firstWorkout({ days: [...plan.days, run] }, tuesday)?.day.dayOfWeek).toBe(2);
    expect(firstWorkout({ days: [run] }, tuesday)?.day.id).toBe('day-1');
  });

  it('spells out the sets', () => {
    expect(setsLabel({ sets: 3, reps: 10 })).toBe('3 sets of 10');
    expect(setsLabel({ sets: 1, reps: 30, timed: true })).toBe('1 set of 30 seconds');
  });
});
