import { describe, expect, it } from '@jest/globals';

import { buildRulePlan } from '../plan';
import type { OnboardingAnswers, PlanDay, WorkoutSession } from '../types';
import { weekCount, weekCountLabel, withReason } from '../you';

const answers: OnboardingAnswers = { goals: ['strength'], experience: 'new', daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
const plan = buildRulePlan(answers, new Date(2026, 10, 23)); // Monday, Wednesday, Friday

function done(date: string, planDayId: string | null, extra: Partial<WorkoutSession> = {}): WorkoutSession {
  const at = new Date(`${date}T10:00:00`).toISOString();
  return {
    id: `${date}-${planDayId}`,
    userId: 'u',
    loggedBy: 'u',
    planDayId,
    title: 'Full body A',
    startedAt: at,
    finishedAt: at,
    sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10 }],
    ...extra,
  };
}

const thursday = new Date(2026, 10, 26, 12, 0);

describe('weekCount', () => {
  it('counts this week only, short workouts in full', () => {
    const s = [done('2026-11-20', 'day-4'), done('2026-11-23', 'day-0'), done('2026-11-25', 'day-2', { short: true })];
    expect(weekCount(plan, s, thursday)).toEqual({ done: 2, planned: 3 });
    expect(weekCount(plan, s, new Date(2026, 10, 30, 7, 0))).toEqual({ done: 0, planned: 3 });
  });

  it('leaves out cardio logged on its own and unfinished workouts', () => {
    const walk = done('2026-11-24', null, { sets: [], cardio: [{ machine: 'outdoor', durationSec: 1800 }] });
    const open = done('2026-11-25', 'day-2', { finishedAt: null });
    expect(weekCount(plan, [walk, open], thursday)).toEqual({ done: 0, planned: 3 });
  });

  it('works with no plan', () => {
    expect(weekCount(null, [done('2026-11-23', null)], thursday)).toEqual({ done: 1, planned: 0 });
  });

  it('counts a runner’s lifts and runs separately, like the plan does', () => {
    const run: NonNullable<PlanDay['cardio']>[number] = {
      machine: 'outdoor',
      name: 'Easy run',
      minutes: 25,
      inclinePct: null,
      cue: '',
      run: { kind: 'easy', blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1500 }] }], week: 1, of: 8 },
    };
    const days = plan.days.map((d) => (d.dayOfWeek === 0 ? { ...d, cardio: [run] } : d));
    expect(weekCount({ days }, [done('2026-11-23', 'day-0')], thursday)).toEqual({ done: 1, planned: 4 });
  });
});

describe('weekCountLabel', () => {
  it('never says more than all of them', () => {
    expect(weekCountLabel({ done: 1, planned: 3 })).toEqual({ value: '1 of 3', label: 'this week' });
    expect(weekCountLabel({ done: 0, planned: 3 }).value).toBe('0 of 3');
    expect(weekCountLabel({ done: 4, planned: 3 })).toEqual({ value: '4', label: 'this week, 3 planned' });
    expect(weekCountLabel({ done: 2, planned: 0 })).toEqual({ value: '2', label: 'this week' });
  });
});

describe('withReason', () => {
  const full: OnboardingAnswers = { ...answers, goalNote: 'Old reason', birthYear: 1980, blackoutDays: [6], trainingDays: [0, 2, 4], scannedEquipment: [], runner: null };

  it('changes the reason and keeps every other answer', () => {
    expect(withReason(full, ['health'], '  Keep up with my kids ')).toEqual({ ...full, goals: ['health'], goalNote: 'Keep up with my kids' });
    expect(full.goalNote).toBe('Old reason');
  });

  it('takes the note off when it is cleared', () => {
    expect(withReason(full, ['health'], ' ')).not.toHaveProperty('goalNote');
  });
});
