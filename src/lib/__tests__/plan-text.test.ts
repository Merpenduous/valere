import { describe, expect, it } from '@jest/globals';

import { readMove, readPlanText, type TextCardio, type TextWeights } from '../plan-text';

const lift = (text: string) => {
  const m = readMove(text) as TextWeights;
  return m && [m.kind, m.name, m.sets, m.reps, m.timed ? 'sec' : 'reps', m.weightLb, m.note];
};
const cardio = (text: string) => {
  const m = readMove(text) as TextCardio;
  return m && [m.kind, m.machine, m.name, m.minutes, m.distance, m.note];
};

describe('one exercise, the ways people write it', () => {
  it.each([
    ['Squat 3x10', 'Squat', 3, 10, 'reps', null, ''],
    ['Squat 3 x 10 @ 135 lb', 'Squat', 3, 10, 'reps', 135, ''],
    ['Bench press: 5x5 185lbs', 'Bench press', 5, 5, 'reps', 185, ''],
    ['3x10 goblet squats', 'Goblet squats', 3, 10, 'reps', null, ''],
    ['Lat pulldown - 3 sets of 12', 'Lat pulldown', 3, 12, 'reps', null, ''],
    ['Romanian deadlift 3 sets x 8-12 reps', 'Romanian deadlift', 3, 8, 'reps', null, '8 to 12 reps.'],
    ['Leg press, 10 reps x 4 sets', 'Leg press', 4, 10, 'reps', null, ''],
    ['Plank 3x30s', 'Plank', 3, 30, 'sec', null, ''],
    ['Plank 3 x 1 min', 'Plank', 3, 60, 'sec', null, ''],
    ['Split squat 3x8 each leg', 'Split squat', 3, 8, 'reps', null, 'Each leg.'],
    ['One-arm row 3x10/side @ 40', 'One-arm row', 3, 10, 'reps', 40, 'Each side.'],
    ['Deadlift 3x5 @ 100kg', 'Deadlift', 3, 5, 'reps', 220, ''],
    ['Deadlift 3x5x225', 'Deadlift', 3, 5, 'reps', 225, ''],
    ['Pull-ups 3 x AMRAP', 'Pull-ups', 3, null, 'reps', null, 'As many good reps as you can.'],
    ['Back squat 5x3 @ 80%', 'Back squat', 5, 3, 'reps', null, '80% of your best.'],
    ['Overhead press 3x8 @ RPE 7', 'Overhead press', 3, 8, 'reps', null, 'RPE 7.'],
    ['Leg curl 3x12 (rest 60s)', 'Leg curl', 3, 12, 'reps', null, 'Rest 60 sec.'],
    ['Bench press 3 x 12, 10, 8', 'Bench press', 3, 8, 'reps', null, 'Sets of 12, 10, 8.'],
    ['Farmer walk 3 x 40 m', 'Farmer walk', 3, 1, 'reps', null, '40 m each set.'],
    ['Push-ups (bodyweight) 3x15', 'Push-ups', 3, 15, 'reps', null, ''],
    // Nothing is made up for what isn't there.
    ['Squat 10 reps', 'Squat', null, 10, 'reps', null, ''],
    ['Bench press', 'Bench press', null, null, 'reps', null, ''],
  ])('%s', (text, ...want) => {
    expect(lift(text)).toEqual(['weights', ...want]);
  });

  it.each([
    ['20 min treadmill', 'treadmill', 'Treadmill', 20, null, ''],
    ['Run 3 miles', 'outdoor', 'Run', null, 3, ''],
    ['Easy run 30 min', 'outdoor', 'Easy run', 30, null, ''],
    ['5k run', 'outdoor', 'Run', null, 3.1, ''],
    ['Bike 45 minutes', 'bike', 'Bike', 45, null, ''],
    ['Row 2000m', 'rower', 'Row', null, 2000, ''],
    ['Walk 20-30 min', 'outdoor', 'Walk', 20, null, '20 to 30 minutes.'],
    ['Long bike ride 1.5 hours', 'bike', 'Long bike ride', 90, null, ''],
    ['Run 6 x 400m', 'outdoor', 'Run', null, 1.5, '6 × 400 m.'],
    ['Swim 30 min', 'other', 'Swim', 30, null, ''],
  ])('%s', (text, ...want) => {
    expect(cardio(text)).toEqual(['cardio', ...want]);
  });

  it('leaves remarks alone', () => {
    for (const s of ['Eat more protein', 'Remember to stretch for 10 minutes or so after every one of these', 'https://example.com', 'Notes from coach', '12']) expect(readMove(s)).toBeNull();
  });
});

const shape = (text: string) => readPlanText(text).days.map((d) => [d.on, d.title, d.moves.map((m) => m.name)]);

describe('a whole plan', () => {
  it('reads days of the week, with the work under them', () => {
    const plan = readPlanText('Monday - Push\n- Bench press 3x8 @ 95\n- Overhead press 3x10\n\nWednesday: Pull\n1. Lat pulldown 3x10\n2) Seated cable row 3x12\n\nThursday: rest\n\nFri (Legs)\n• Squat 5x5\n• Plank 3x30s\n20 min bike');
    expect(plan.days.map((d) => [d.on, d.title, d.moves.length])).toEqual([[[0], 'Push', 2], [[2], 'Pull', 2], [[4], 'Legs', 3]]);
    expect(plan.left).toEqual([]);
  });

  it('reads a day on one line', () => {
    expect(shape('Mon: Squat 3x10, Bench 3x10, Row 3x10\nTues & Thurs: run 30 min')).toEqual([[[0], '', ['Squat', 'Bench', 'Row']], [[1, 3], '', ['Run']]]);
    expect(shape('Sat: Long run: 6 miles')).toEqual([[[5], 'Long run', ['Long run']]]);
  });

  it('one workout on several days', () => {
    expect(shape('Mon/Wed/Fri: Full body\nSquat 3x10')).toEqual([[[0, 2, 4], 'Full body', ['Squat']]]);
    expect(shape('M/W/F\nSquat 3x10')).toEqual([[[0, 2, 4], '', ['Squat']]]);
  });

  it('days with a number, a letter or only a name', () => {
    expect(shape('Day 1: Upper\nBench 3x8\nDay 2 - Lower\nSquat 3x8')).toEqual([[[], 'Upper', ['Bench']], [[], 'Lower', ['Squat']]]);
    expect(shape('Day 1 (Monday): Upper\nBench 3x8')).toEqual([[[0], 'Upper', ['Bench']]]);
    expect(shape('Workout A\nSquat 5x5\nWorkout B\nDeadlift 1x5')).toEqual([[[], '', ['Squat']], [[], '', ['Deadlift']]]);
    expect(shape('Push day\nBench 3x8\nPull day\nRows 3x8\nLeg day\nSquat 3x8')).toEqual([[[], 'Push day', ['Bench']], [[], 'Pull day', ['Rows']], [[], 'Leg day', ['Squat']]]);
  });

  it('a heading inside a day is not another day', () => {
    expect(shape('Monday\nWarm up\n5 min treadmill\nMain lifts:\nSquat 3x5\nCore\nPlank 3x30s')).toEqual([[[0], '', ['Treadmill', 'Squat', 'Plank']]]);
  });

  it('with no days at all it is one workout', () => {
    expect(shape('Squat 3x10\nBench press 3x10')).toEqual([[[], '', ['Squat', 'Bench press']]]);
  });

  it('the day after the name, and a weight after the reps', () => {
    const plan = readPlanText('PUSH/PULL\n\nPUSH (Monday)\nBarbell Bench Press – 4 × 6–8 @ 155 lbs\nPull day - Wednesday\nBarbell rows 4x8 (135)');
    expect(plan.days).toMatchObject([
      { on: [0], title: 'PUSH', moves: [{ name: 'Barbell Bench Press', sets: 4, reps: 6, weightLb: 155, note: '6 to 8 reps.' }] },
      { on: [2], title: 'Pull day', moves: [{ name: 'Barbell rows', sets: 4, reps: 8, weightLb: 135 }] },
    ]);
    expect(plan.left).toEqual([]);
  });

  it('several on a line with nothing between them', () => {
    const plan = readPlanText('wed squat 5x5 200 ohp 5x5 95 deadlift 1x5 275');
    expect(plan.days[0].moves).toMatchObject([{ name: 'Squat', weightLb: 200 }, { name: 'OHP', weightLb: 95 }, { name: 'Deadlift', sets: 1, weightLb: 275 }]);
    expect(shape('Lower A: Back squat 3x5, RDL 3x8\nUpper A: Bench 3x5, Row 3x8')).toEqual([[[], 'Lower A', ['Back squat', 'RDL']], [[], 'Upper A', ['Bench', 'Row']]]);
  });

  it('a runner’s week, and a day that doesn’t say what to do', () => {
    const plan = readPlanText('Monday: Run 3 miles easy\nTuesday: Strength training 30 min\nWednesday: 4x400m repeats\nSaturday: Rest\nSunday: Long run 8 miles\nFriday: Yoga 45 min');
    expect(plan.days.map((d) => [d.on[0], d.moves[0]])).toMatchObject([
      [0, { machine: 'outdoor', name: 'Run easy', distance: 3 }],
      [2, { machine: 'outdoor', distance: 1, note: '4 × 400 m.' }],
      [6, { name: 'Long run', distance: 8 }],
      [4, { machine: 'other', name: 'Yoga', minutes: 45 }],
    ]);
    expect(plan.left).toEqual(['Tuesday: Strength training 30 min']);
  });

  it('a table out of a spreadsheet', () => {
    const plan = readPlanText('Monday\nBench press\t3\t10\t95\nLat pulldown\t3\t12\n| Squat | 5 | 5 | 135 lb |');
    expect(plan.days[0].moves).toMatchObject([{ name: 'Bench press', sets: 3, reps: 10, weightLb: 95 }, { name: 'Lat pulldown', sets: 3, reps: 12 }, { name: 'Squat', sets: 5, reps: 5, weightLb: 135 }]);
  });

  it('hands back what it could not read, and stops at the second week', () => {
    const plan = readPlanText('My 12 week plan from the gym\nWeek 1\nMonday\nSquat 3x10\nDrink lots of water today\nWeek 2\nMonday\nSquat 4x10');
    expect(plan.days).toHaveLength(1);
    expect(plan.days[0].moves).toHaveLength(1);
    expect(plan.left).toEqual(['My 12 week plan from the gym', 'Drink lots of water today']);
    expect(plan.moreWeeks).toBe(true);
  });

  it('never trips over odd text', () => {
    for (const s of ['', '\n\n', ':::', '----', 'Monday', 'x'.repeat(20000), '3x', '😀 😀', 'Mon Tue Wed', '('.repeat(500), '1 1 1 1 1 1 1 1 '.repeat(300)]) expect(readPlanText(s).days).toEqual([]);
  });
});
