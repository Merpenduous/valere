import { describe, expect, it } from '@jest/globals';

import { ageFrom, liftKind, parseBirthYear, progressionFor, suggestLoad } from '../coach';
import type { Effort, WorkoutSession } from '../types';

const now = new Date('2026-11-29T12:00:00');

function at(daysAgo: number, weightLb: number | null, reps: number[], effort: Effort | null, exercise = 'Goblet squat'): WorkoutSession {
  const d = new Date(now.getTime() - daysAgo * 86400000).toISOString();
  return {
    id: d,
    userId: 'u',
    loggedBy: 'u',
    planDayId: null,
    title: 'W',
    startedAt: d,
    finishedAt: d,
    sets: reps.map((r, i) => ({ exercise, setIndex: i, weightLb, reps: r, effort })),
  };
}

const plan = { startWeightLb: 20, reps: 10 };
const adult = { birthYear: 1990, experience: 'tried' as const };
const senior = { birthYear: 1956, experience: 'tried' as const };
const teen = { birthYear: 2012, experience: 'new' as const };

describe('age', () => {
  it('reads birth years', () => {
    expect(ageFrom(1990, now)).toBe(36);
    expect(ageFrom(null, now)).toBeNull();
    expect(parseBirthYear('1985', now)).toBe(1985);
    expect(parseBirthYear('85', now)).toBeNull();
    expect(parseBirthYear('2024', now)).toBeNull();
  });
});

describe('progressionFor', () => {
  it('uses bigger jumps for lower body and smaller for arms', () => {
    expect(liftKind('Goblet squat')).toBe('lower');
    expect(liftKind('Dumbbell lateral raise')).toBe('small');
    expect(liftKind('Lat pulldown')).toBe('upper');
    expect(progressionFor(adult, 'Leg press', 150).step).toBe(10);
    expect(progressionFor(adult, 'Lat pulldown', 80).step).toBe(5);
    expect(progressionFor(adult, 'Dumbbell curl', 20).step).toBe(2.5);
  });

  it('never jumps more than about 10% of the load', () => {
    expect(progressionFor(adult, 'Goblet squat', 20).step).toBe(2.5);
  });

  it('slows down and shrinks jumps with age', () => {
    const young = progressionFor(adult, 'Leg press', 150, { now });
    const old = progressionFor(senior, 'Leg press', 150, { now });
    expect(old.step).toBeLessThan(young.step);
    expect(old.everyDays).toBeGreaterThan(young.everyDays);
    expect(progressionFor({ birthYear: 1981 }, 'Leg press', 150, { now }).everyDays).toBe(7);
  });

  it('goes slower on a sore spot', () => {
    const sore = progressionFor({ ...adult, limitations: ['knees'] }, 'Leg press', 150, { now });
    expect(sore.step).toBe(5);
    expect(sore.everyDays).toBeGreaterThan(progressionFor(adult, 'Leg press', 150, { now }).everyDays);
  });

  it('progresses reps for bodyweight moves', () => {
    expect(progressionFor(adult, 'Push-up', null)).toMatchObject({ step: 1, unit: 'reps' });
    expect(progressionFor(adult, 'Plank', null, { timed: true })).toMatchObject({ step: 5, unit: 'sec' });
  });
});

describe('suggestLoad', () => {
  it('starts lighter for older and younger lifters', () => {
    expect(suggestLoad([], 'Goblet squat', plan, adult, now).weightLb).toBe(20);
    expect(suggestLoad([], 'Goblet squat', plan, senior, now).weightLb).toBe(15);
    expect(suggestLoad([], 'Goblet squat', plan, { birthYear: 1968 }, now).weightLb).toBe(17.5);
    expect(suggestLoad([], 'Goblet squat', plan, teen, now).weightLb).toBe(15);
  });

  it('adds weight when it felt easy', () => {
    const s = suggestLoad([at(1, 40, [10, 10, 10], 'easy')], 'Goblet squat', plan, adult, now);
    expect(s.change).toBe('up');
    expect(s.weightLb).toBe(45);
  });

  it('adds weight on Just right once the time has passed', () => {
    const due = suggestLoad([at(6, 40, [10, 10, 10], 'right')], 'Goblet squat', plan, adult, now);
    expect(due).toMatchObject({ change: 'up', weightLb: 45 });
    const soon = suggestLoad([at(1, 40, [10, 10, 10], 'right'), at(3, 35, [10, 10, 10], 'right')], 'Goblet squat', plan, adult, now);
    expect(soon).toMatchObject({ change: 'hold', weightLb: 40 });
    expect(soon.reason).toMatch(/next jump to 45 lb/);
  });

  it('waits longer for a 70 year old than a 36 year old', () => {
    const hist = [at(8, 40, [10, 10, 10], 'right')];
    expect(suggestLoad(hist, 'Goblet squat', plan, adult, now).change).toBe('up');
    expect(suggestLoad(hist, 'Goblet squat', plan, senior, now).change).toBe('hold');
  });

  it('holds when reps were missed and drops when they fell well short', () => {
    expect(suggestLoad([at(7, 40, [10, 9, 9], 'right')], 'Goblet squat', plan, adult, now)).toMatchObject({ change: 'hold', weightLb: 40 });
    expect(suggestLoad([at(7, 40, [10, 7, 6], 'hard')], 'Goblet squat', plan, adult, now)).toMatchObject({ change: 'down', weightLb: 35 });
  });

  it('backs off after two rough workouts in a row', () => {
    const s = suggestLoad([at(2, 50, [8, 8, 7], 'hard'), at(5, 50, [9, 8, 8], 'hard')], 'Goblet squat', plan, adult, now);
    expect(s).toMatchObject({ change: 'deload', weightLb: 45 });
  });

  it('treats group sets with no effort as Just right only after two workouts with every rep hit', () => {
    expect(suggestLoad([at(7, 40, [10, 10, 10], null)], 'Goblet squat', plan, adult, now).change).toBe('hold');
    expect(suggestLoad([at(7, 40, [10, 10, 10], null), at(11, 40, [10, 10, 10], null)], 'Goblet squat', plan, adult, now).change).toBe('up');
  });

  it('adds reps to bodyweight moves', () => {
    const s = suggestLoad([at(7, null, [10, 10], 'right', 'Push-up')], 'Push-up', { startWeightLb: null, reps: 10 }, adult, now);
    expect(s).toMatchObject({ weightLb: null, reps: 11, change: 'up' });
  });

  it('works with no profile at all', () => {
    expect(suggestLoad([at(7, 40, [10, 10, 10], 'right')], 'Goblet squat', plan, null, now).weightLb).toBe(45);
  });
});

describe('a workout with no answer on how hard it was', () => {
  const NOW = new Date(2026, 5, 15, 9);
  const at = (daysAgo: number) => new Date(2026, 5, 15 - daysAgo, 8).toISOString();
  const row = (daysAgo: number, effort: 'right' | null, top = 20) => ({
    id: `q${daysAgo}`, userId: 'u', loggedBy: 'u', planDayId: null, title: 'A', startedAt: at(daysAgo), finishedAt: at(daysAgo),
    sets: [0, 1, 2].map((setIndex) => ({ exercise: 'Goblet squat', setIndex, weightLb: top, reps: 10, effort })),
  });
  const plan = { startWeightLb: 20, reps: 10 };
  it('does not add weight after one, and does after two in a row or with an answer', () => {
    expect(suggestLoad([row(4, null)], 'Goblet squat', plan, { experience: 'new' }, NOW)).toMatchObject({ change: 'hold', weightLb: 20 });
    expect(suggestLoad([row(4, 'right')], 'Goblet squat', plan, { experience: 'new' }, NOW).change).toBe('up');
    expect(suggestLoad([row(4, null), row(7, null)], 'Goblet squat', plan, { experience: 'new' }, NOW).change).toBe('up');
  });
});
