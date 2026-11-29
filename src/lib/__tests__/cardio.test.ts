import { describe, expect, it } from '@jest/globals';

import {
  cardioBests,
  cardioThisWeek,
  cardioTitle,
  cleanEntry,
  cleanPlanCardio,
  entrySummary,
  formatDuration,
  formFromPlan,
  fromForm,
  lastCardioOn,
  machineSpec,
  parseDuration,
  sessionSummary,
  toForm,
  weeklyCardioMinutes,
} from '../cardio';
import { buildRulePlan, isValidPlan, ruleCardio, withRuleCardio } from '../plan';
import { computeStats } from '../progress';
import type { CardioEntry, OnboardingAnswers, WorkoutSession } from '../types';

function session(startedAt: string, cardio: CardioEntry[], sets: WorkoutSession['sets'] = []): WorkoutSession {
  return { id: startedAt, userId: 'u', loggedBy: 'u', planDayId: null, title: 'Treadmill', startedAt, finishedAt: startedAt, sets, cardio };
}

const treadmill: CardioEntry = { machine: 'treadmill', durationSec: 1800, distance: 2.1, inclinePct: 6, avgHeartRate: 142 };

describe('time', () => {
  it('reads minutes, minutes:seconds and hours', () => {
    expect(parseDuration('30')).toBe(1800);
    expect(parseDuration('32:15')).toBe(1935);
    expect(parseDuration('22.5')).toBe(1350);
    expect(parseDuration('1:05:00')).toBe(3900);
    expect(parseDuration('0:45')).toBe(45);
  });

  it('rejects things that are not a time', () => {
    for (const bad of ['', 'abc', '5:75', '1:2:3:4', ':30']) expect(parseDuration(bad)).toBeNull();
  });

  it('round-trips through the form', () => {
    expect(formatDuration(1935)).toBe('32:15');
    expect(formatDuration(1800)).toBe('30');
    expect(parseDuration(formatDuration(1935))).toBe(1935);
  });
});

describe('machines', () => {
  it('tracks incline, distance and heart rate on a treadmill', () => {
    const keys = machineSpec('treadmill').fields.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['inclinePct', 'distance', 'avgHeartRate']));
  });

  it('gives each machine the numbers its console shows', () => {
    expect(machineSpec('rower').fields.map((f) => f.key)).toContain('strokeRate');
    expect(machineSpec('rower').distanceUnit).toBe('m');
    expect(machineSpec('stairs').fields.map((f) => f.key)).toContain('floors');
    expect(machineSpec('bike').fields.map((f) => f.key)).not.toContain('inclinePct');
  });

  it('falls back to other cardio for an unknown machine', () => {
    expect(machineSpec('trampoline').id).toBe('other');
  });
});

describe('fromForm', () => {
  it('builds a treadmill entry from typed values', () => {
    const res = fromForm({ machine: 'treadmill', time: '30', values: { inclinePct: '6', distance: '2.1', avgHeartRate: '142', speedMph: '' } });
    expect(res).toEqual({ entry: treadmill });
  });

  it('needs a time', () => {
    expect(fromForm({ machine: 'treadmill', time: '', values: {} })).toHaveProperty('error');
    expect(fromForm({ machine: 'treadmill', time: '0', values: {} })).toHaveProperty('error');
  });

  it('rejects numbers out of range or not whole', () => {
    expect(fromForm({ machine: 'treadmill', time: '30', values: { avgHeartRate: '400' } })).toHaveProperty('error');
    expect(fromForm({ machine: 'treadmill', time: '30', values: { avgHeartRate: '141.5' } })).toHaveProperty('error');
    expect(fromForm({ machine: 'treadmill', time: '30', values: { inclinePct: '90' } })).toHaveProperty('error');
  });

  it('ignores numbers that do not belong to the machine', () => {
    const res = fromForm({ machine: 'bike', time: '20', values: { inclinePct: '6', level: '8' } });
    expect(res).toEqual({ entry: { machine: 'bike', durationSec: 1200, level: 8 } });
  });

  it('round-trips an entry through the edit form', () => {
    expect(fromForm(toForm(treadmill))).toEqual({ entry: treadmill });
  });
});

describe('cleanEntry', () => {
  it('drops nulls, stray fields and bad numbers', () => {
    const dirty = { ...treadmill, strokeRate: 30, calories: null, speedMph: NaN } as CardioEntry;
    expect(cleanEntry(dirty)).toEqual(treadmill);
  });
});

describe('summaries', () => {
  it('describes an entry in one line', () => {
    expect(entrySummary(treadmill)).toBe('Treadmill · 30 min · 2.1 mi · 6% incline · 142 bpm');
    expect(entrySummary({ machine: 'rower', durationSec: 600, distance: 2000, strokeRate: 24 }, false)).toBe('10 min · 2000 m · 24 spm');
  });

  it('describes a workout with sets, cardio or both', () => {
    const set = { exercise: 'Squat', setIndex: 0, weightLb: 50, reps: 10 };
    expect(sessionSummary(session('2026-11-23T10:00:00', [treadmill]))).toBe('Treadmill 30 min');
    expect(sessionSummary(session('2026-11-23T10:00:00', [treadmill], [set, set]))).toBe('2 sets · Treadmill 30 min');
    expect(sessionSummary({ ...session('2026-11-23T10:00:00', []), cardio: undefined, sets: [set] })).toBe('1 sets');
  });

  it('titles a cardio-only workout by its machine', () => {
    expect(cardioTitle([treadmill])).toBe('Treadmill');
    expect(cardioTitle([treadmill, { machine: 'bike', durationSec: 600 }])).toBe('Cardio');
  });
});

describe('progress', () => {
  const sessions = [
    session('2026-11-16T10:00:00', [{ machine: 'treadmill', durationSec: 1200, distance: 1.2 }]),
    session('2026-11-23T10:00:00', [treadmill]),
    session('2026-11-25T10:00:00', [
      { machine: 'treadmill', durationSec: 900, distance: 1 },
      { machine: 'rower', durationSec: 600, distance: 1609.344 },
    ]),
  ];
  const now = new Date('2026-11-27T12:00:00');

  it('adds up cardio minutes per week', () => {
    expect(weeklyCardioMinutes(sessions)).toEqual([
      { weekStart: '2026-11-16', value: 20 },
      { weekStart: '2026-11-23', value: 55 },
    ]);
  });

  it('totals this week, counting rower meters as miles', () => {
    expect(cardioThisWeek(sessions, now)).toEqual({ minutes: 55, miles: 4.1, sessions: 2 });
  });

  it('finds the longest and farthest on each machine', () => {
    const bests = cardioBests(sessions);
    expect(bests.find((b) => b.machine === 'treadmill')).toMatchObject({ longestSec: 1800, farthest: 2.1 });
    expect(bests.find((b) => b.machine === 'rower')).toMatchObject({ longestSec: 600 });
  });

  it('remembers the last entry on a machine', () => {
    expect(lastCardioOn(sessions, 'treadmill')).toMatchObject({ durationSec: 900 });
    expect(lastCardioOn(sessions, 'bike')).toBeNull();
  });

  it('counts a cardio-only workout as a workout and toward the streak', () => {
    const stats = computeStats(sessions, now);
    expect(stats.workouts).toBe(3);
    expect(stats.streakWeeks).toBe(2);
    expect(stats.records).toEqual([]);
  });
});

describe('cardio in plans', () => {
  const base: OnboardingAnswers = { goals: ['strength'], experience: 'new', daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };

  it('leaves strength-only plans alone', () => {
    expect(ruleCardio(base)).toBeNull();
    const plan = buildRulePlan(base);
    expect(withRuleCardio(plan, base)).toBe(plan);
  });

  it('adds a treadmill incline walk for fat loss or health in a gym', () => {
    const answers = { ...base, goals: ['fat_loss' as const] };
    const plan = withRuleCardio(buildRulePlan(answers), answers);
    for (const d of plan.days) {
      expect(d.cardio).toEqual([expect.objectContaining({ machine: 'treadmill', minutes: 12, inclinePct: 6 })]);
      expect(d.exercises).toHaveLength(5);
    }
    expect(plan.rationale).toMatch(/12 minutes of incline walk/);
    expect(isValidPlan(plan)).toBe(true);
  });

  it('picks a bike for sore knees and a walk outside without a gym', () => {
    expect(ruleCardio({ ...base, goals: ['health'], limitations: ['knees'] })?.machine).toBe('bike');
    expect(ruleCardio({ ...base, goals: ['health'], equipment: 'dumbbells' })?.machine).toBe('outdoor');
  });

  it('makes room in a 30 minute session', () => {
    const answers = { ...base, goals: ['health' as const], minutes: 30 as const };
    const plan = withRuleCardio(buildRulePlan(answers), answers);
    expect(plan.days[0].exercises).toHaveLength(3);
    expect(plan.days[0].cardio?.[0].minutes).toBe(10);
  });

  it('accepts a cardio-only day but not an empty one', () => {
    const cardio = [{ machine: 'treadmill' as const, name: 'Incline walk', minutes: 30, cue: '' }];
    const day = { id: 'day-0', dayOfWeek: 0, title: 'Cardio', exercises: [] };
    expect(isValidPlan({ rationale: '', days: [{ ...day, cardio }] })).toBe(true);
    expect(isValidPlan({ rationale: '', days: [{ ...day, cardio: [] }] })).toBe(false);
    expect(isValidPlan({ rationale: '', days: [day] })).toBe(false);
  });

  it('cleans cardio that came back from the AI coach', () => {
    const cleaned = cleanPlanCardio([
      { machine: 'treadmill', name: ' Incline walk ', minutes: 12.4, inclinePct: 5, cue: 'Easy pace.' },
      { machine: 'jetpack', name: 'Fly', minutes: 10, cue: '' },
      { machine: 'bike', name: '', minutes: 0, cue: '' },
      { machine: 'rower', minutes: 8 },
    ]);
    expect(cleaned).toEqual([
      { machine: 'treadmill', name: 'Incline walk', minutes: 12, inclinePct: 5, cue: 'Easy pace.' },
      { machine: 'rower', name: 'Rower', minutes: 8, inclinePct: null, cue: '' },
    ]);
    expect(cleanPlanCardio(undefined)).toEqual([]);
  });

  it('prefills the logger from the plan', () => {
    expect(formFromPlan({ machine: 'treadmill', name: 'Incline walk', minutes: 12, inclinePct: 6, cue: '' })).toEqual({
      machine: 'treadmill',
      time: '12',
      values: { inclinePct: '6' },
    });
    expect(formFromPlan({ machine: 'bike', name: 'Ride', minutes: 15, inclinePct: 6, cue: '' }).values).toEqual({});
  });
});
