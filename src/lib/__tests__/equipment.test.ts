import { describe, expect, it } from '@jest/globals';

import { mergeEquipment, toSaved } from '../equipment';
import { alternativeFor, buildRulePlan } from '../plan';
import type { OnboardingAnswers, ScannedEquipment } from '../types';

const legPress: ScannedEquipment = {
  id: 'eq-1',
  name: 'Leg press',
  kind: 'machine',
  scannedAt: '2026-11-29T00:00:00.000Z',
  exercises: [
    { name: 'Leg press', slot: 'squat', reps: 10, startWeightLb: 90, cue: 'Feet flat, knees track your toes.', hardOn: ['knees'] },
    { name: 'Single-leg press', slot: 'single_leg', reps: 8, startWeightLb: 40, cue: 'One foot centered.', hardOn: [] },
  ],
};
const rowMachine: ScannedEquipment = {
  id: 'eq-2',
  name: 'Seated row machine',
  kind: 'machine',
  scannedAt: '2026-11-29T00:00:00.000Z',
  exercises: [
    { name: 'Machine row', slot: 'pull', reps: 12, startWeightLb: 40, cue: 'Chest on the pad, elbows back.', hardOn: [] },
    { name: 'Wide-grip machine row', slot: 'pull', reps: 12, startWeightLb: 30, cue: 'Elbows out.', hardOn: [] },
  ],
};

const base: OnboardingAnswers = {
  goals: ['strength'],
  experience: 'new',
  daysPerWeek: 3,
  minutes: 45,
  equipment: 'gym',
  limitations: [],
  scannedEquipment: [legPress, rowMachine],
};

describe('scanned equipment in the rule plan', () => {
  it('builds sessions around scanned machines and names them', () => {
    const plan = buildRulePlan(base);
    const a = plan.days[0].exercises.map((e) => e.name);
    expect(a).toContain('Leg press');
    expect(a).toContain('Machine row');
    // The B day gets the second scanned pull move.
    expect(plan.days[1].exercises.map((e) => e.name)).toContain('Wide-grip machine row');
    expect(plan.rationale).toMatch(/Leg press/);
  });

  it('skips a scanned move that hits a listed limitation', () => {
    const plan = buildRulePlan({ ...base, limitations: ['knees'] });
    const names = plan.days.flatMap((d) => d.exercises.map((e) => e.name));
    expect(names).not.toContain('Leg press');
    expect(names).toContain('Box goblet squat');
  });

  it('is unchanged without scans', () => {
    const plain = buildRulePlan({ ...base, scannedEquipment: undefined });
    expect(plain.days[0].exercises[0].name).toBe('Goblet squat');
  });
});

describe('swapping with scanned equipment', () => {
  const day = { id: 'day-0', dayOfWeek: 0, title: 'A', exercises: [] as never[] };

  it('offers scanned moves first for a move Val named', () => {
    const row = { name: 'Chest-supported row', sets: 3, reps: 12, startWeightLb: 40, cue: '' };
    const next = alternativeFor(row, { ...day, exercises: [row] }, base);
    expect(next?.name).toBe('Machine row');
    expect(next?.sets).toBe(3);
  });

  it('knows the pattern of a scanned move and swaps it within that pattern', () => {
    const mr = { name: 'Machine row', sets: 3, reps: 12, startWeightLb: 40, cue: '' };
    expect(alternativeFor(mr, { ...day, exercises: [mr] }, base)?.name).toBe('Wide-grip machine row');
  });
});

describe('mergeEquipment', () => {
  it('replaces a re-scanned machine instead of duplicating it', () => {
    const again = toSaved([{ name: 'leg press', kind: 'machine', exercises: [] }]);
    const merged = mergeEquipment([legPress, rowMachine], again);
    expect(merged).toHaveLength(2);
    expect(merged.map((m) => m.name)).toEqual(['Seated row machine', 'leg press']);
    expect(merged[1].id).toMatch(/^eq-/);
  });
});
