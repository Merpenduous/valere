import { describe, expect, it } from '@jest/globals';

import { GUIDE_TITLES } from '../exercise-guides';
import { type Muscle, muscleOf } from '../muscles';
import type { ScannedEquipment } from '../types';

describe('which part an exercise is for', () => {
  const cases: [Muscle, string[]][] = [
    ['legs', ['Goblet squat', 'Leg press', 'Calf press', 'Walking lunges', 'Step-ups', 'Leg extension', 'Bulgarian split squat']],
    ['glutes', ['Romanian deadlift', 'DB RDL', 'Seated leg curl', 'Hip thrusts', 'Single-leg glute bridge', 'KB swings']],
    ['chest', ['Dumbbell bench press', 'Push-ups', 'pushup', 'Incline dumbbell press', 'Cable flyes', 'Dips']],
    ['back', ['Lat pulldowns', 'Pull-ups', 'Chin-up', 'Bent-over row', 'Seated cable rows', 'Shrugs']],
    ['shoulders', ['Overhead press', 'Seated dumbbell shoulder press', 'Lateral raises', 'Rear delt fly', 'Face pulls', 'Upright row', 'Pike push-up']],
    ['arms', ['Biceps curl', 'Hammer curls', 'Triceps pushdowns', 'Tricep dip', 'Skull crushers', 'Close-grip bench press']],
    ['core', ['Plank', 'Side plank', 'Hanging leg raise', 'Sit-ups', 'Russian twists', 'Farmer carry']],
    ['other', ['Burpees', 'Kettlebell clean', 'Something I made up']],
  ];
  it.each(cases)('%s', (muscle, names) => {
    expect(names.map((n) => [n, muscleOf(n)])).toEqual(names.map((n) => [n, muscle]));
  });
  it('places every move Valentior has a guide for, apart from the two whole-body ones', () => {
    expect(GUIDE_TITLES.filter((t) => muscleOf(t) === 'other')).toEqual(['Burpee', 'Jumping jack']);
  });
  it('asks the scanned machine when the name says nothing', () => {
    const scanned: ScannedEquipment[] = [
      { id: 'x', name: 'Machine', kind: 'machine', scannedAt: '', exercises: [{ name: 'Vertical trainer 3000', slot: 'pull', reps: 10, startWeightLb: 20, cue: '', hardOn: [] }] },
    ];
    expect(muscleOf('Vertical trainer 3000', scanned)).toBe('back');
    expect(muscleOf('Vertical trainer 3000')).toBe('other');
  });
});
