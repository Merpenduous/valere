import { describe, expect, it, jest } from '@jest/globals';

import type { CoachProfile } from '../coach';
import { estimateOneRepMax, shareForReps } from '../one-rep-max';
import {
  BAR_LB,
  firstSingle,
  firstTry,
  type Gear,
  gearFor,
  judgeFeel,
  judgeSet,
  judgeSingles,
  type Lifting,
  liftingFrom,
  maxWarmUps,
  MOST_SINGLES,
  MOST_TRIES,
  movingUp,
  notch,
  perHand,
  roundDown,
  type Single,
  startFromMax,
  startFromReps,
  startPlan,
  type Tried,
} from '../starting-weight';
import type { PlanExercise, WorkoutSession } from '../types';
import { startsAt } from '../workout-flow';

jest.mock('../local-storage', () => ({}));

const NOW = new Date('2026-12-29T15:00:00Z');
const move = (name: string, startWeightLb: number | null = 0, reps = 10): PlanExercise => ({ name, sets: 3, reps, startWeightLb, cue: '' });
const aged = (age: number | null, more: CoachProfile = {}): CoachProfile => ({ birthYear: age === null ? null : 2026 - age, ...more });
const planFor = (age: number | null, lifting: Lifting, name = 'Barbell bench press', gear: Gear = 'barbell', more: CoachProfile = {}, reps = 10) => startPlan(move(name, 0, reps), aged(age, more), lifting, gear, NOW);
const workout = (daysAgo: number, exercise: string, weightLb: number | null, reps = 10): WorkoutSession => {
  const at = new Date(NOW.getTime() - daysAgo * 864e5).toISOString();
  return { id: `${daysAgo}-${exercise}`, userId: 'alex', loggedBy: 'alex', planDayId: null, title: 'A', startedAt: at, finishedAt: at, sets: [{ exercise, setIndex: 0, weightLb, reps }] };
};
const started = (v: ReturnType<typeof judgeSet>) => {
  if (!('start' in v)) throw new Error('asked for another try');
  return v.start;
};
const again = (v: ReturnType<typeof judgeSet>) => {
  if (!('again' in v)) throw new Error('gave an answer');
  return v.again;
};

describe('one-rep max math', () => {
  it('follows the NSCA chart', () => {
    expect([1, 2, 3, 5, 8, 10, 12].map(shareForReps)).toEqual([1, 0.95, 0.93, 0.87, 0.8, 0.75, 0.7]);
    expect(shareForReps(11)).toBeCloseTo(0.725);
    for (let r = 1; r < 40; r++) expect(shareForReps(r + 1)).toBeLessThanOrEqual(shareForReps(r));
    expect(shareForReps(99)).toBe(0.5);
  });
  it('estimates a max, counting the reps left, and says nothing past 12', () => {
    expect(estimateOneRepMax(150, 8)).toBeCloseTo(187.5);
    expect(estimateOneRepMax(75, 8, 2)).toBeCloseTo(100);
    expect(estimateOneRepMax(200, 1)).toBe(200);
    expect(estimateOneRepMax(75, 10, 3)).toBeNull();
    for (const [w, r, l] of [[0, 8, 2], [null, 8, 2], [50, 0, 0], [NaN, 5, 0], [50, NaN, 0], [50, 5, -1]] as const) expect(estimateOneRepMax(w, r, l)).toBeNull();
  });
});

describe('who gets which way', () => {
  it('never works out a max for a child or an unknown age, whatever else is said', () => {
    for (const age of [null, 8, 12, 15, 17, 18]) {
      for (const lifting of ['new', 'some', 'steady'] as const) {
        const p = planFor(age, lifting);
        expect([p.path, p.max]).toEqual(['form', false]);
        expect(p.noMax).toBeTruthy();
      }
    }
    expect(planFor(null, 'steady').minor).toBe(false);
    expect(planFor(17, 'steady').minor).toBe(true);
    // The birthday may not have come yet.
    expect(planFor(18, 'steady').minor).toBe(true);
    expect(planFor(19, 'steady').path).toBe('estimate');
  });
  it('offers a max test only to adults with six months behind them, on big barbell and machine lifts', () => {
    expect(planFor(45, 'steady').max).toBe(true);
    expect(planFor(70, 'steady').max).toBe(true);
    expect(planFor(45, 'steady', 'Leg press', 'machine').max).toBe(true);
    expect(planFor(45, 'new').max).toBe(false);
    expect(planFor(45, 'some').max).toBe(false);
    expect(planFor(45, 'steady', 'Dumbbell bench press', 'dumbbell').max).toBe(false);
    expect(planFor(45, 'steady', 'Leg extension', 'machine').max).toBe(false);
    expect(planFor(45, 'steady', 'Barbell bench press', 'barbell', { limitations: ['shoulders'] }).max).toBe(false);
    expect(planFor(45, 'steady', 'Barbell bench press', 'barbell', { limitations: ['knees'] }).max).toBe(true);
  });
  it('starts lighter for new lifters, from 65 and for a sore spot', () => {
    const share = (age: number, l: Lifting, more?: CoachProfile) => planFor(age, l, undefined, undefined, more).share;
    expect([share(45, 'new'), share(45, 'some'), share(45, 'steady')]).toEqual([0.5, 0.6, 0.7]);
    expect([share(64, 'new'), share(65, 'new'), share(65, 'some'), share(65, 'steady')]).toEqual([0.5, 0.4, 0.5, 0.6]);
    expect(share(45, 'steady', { limitations: ['shoulders'] })).toBe(0.6);
    expect(share(80, 'new', { limitations: ['shoulders'] })).toBe(0.4);
  });
  it('raises very low rep counts for beginners, older adults and children, and leaves the rest', () => {
    const reps = (age: number | null, l: Lifting, n: number) => planFor(age, l, undefined, undefined, {}, n).reps;
    expect([reps(45, 'new', 5), reps(70, 'steady', 5), reps(12, 'new', 3), reps(45, 'steady', 5), reps(45, 'new', 12)]).toEqual([10, 10, 10, 5, 12]);
    expect(reps(12, 'new', 20)).toBe(15);
  });
});

describe('what the app already knows', () => {
  it('reads how long someone has lifted from the profile and their workouts', () => {
    expect(liftingFrom(null, [], NOW)).toBeNull();
    expect(liftingFrom({ experience: 'new' }, [], NOW)).toBe('new');
    expect(liftingFrom({ experience: 'tried' }, [], NOW)).toBe('new');
    expect(liftingFrom({ experience: 'returning' }, [], NOW)).toBe('some');
    const every4 = (n: number) => Array.from({ length: n }, (_, i) => workout(i * 5, 'Leg press', 100));
    expect(liftingFrom({ experience: 'new' }, every4(10), NOW)).toBe('some');
    expect(liftingFrom({ experience: 'new' }, every4(45), NOW)).toBe('steady');
    // Forty workouts in two months is not half a year, and neither are push-ups or lifts from years ago.
    expect(liftingFrom({ experience: 'new' }, Array.from({ length: 45 }, (_, i) => workout(i, 'Leg press', 100)), NOW)).toBe('some');
    expect(liftingFrom({ experience: 'new' }, Array.from({ length: 45 }, (_, i) => workout(i * 5, 'Push-up', null)), NOW)).toBe('new');
    expect(liftingFrom({ experience: 'new' }, Array.from({ length: 45 }, (_, i) => workout(900 + i * 5, 'Leg press', 100)), NOW)).toBe('new');
  });
  it('tells the gear from the name or the guide, and asks when neither says', () => {
    const g = (name: string) => gearFor(move(name));
    expect(g('Barbell back squat')).toBe('barbell');
    expect(g('DB bench press')).toBe('dumbbell');
    expect(g('Goblet squat')).toBe('dumbbell');
    expect(g('Lat pulldown')).toBe('machine');
    expect(g('Leg press')).toBe('machine');
    expect(g('Band row')).toBe('band');
    expect(g('Kettlebell swing')).toBe('kettlebell');
    expect(g('Zercher thing')).toBeNull();
    expect(gearFor(move('Push-up', null))).toBe('body');
  });
  it('says each hand only when there is one in each hand', () => {
    expect(perHand('Dumbbell bench press', 'dumbbell')).toBe(true);
    expect(perHand('Goblet squat', 'dumbbell')).toBe(false);
    expect(perHand('One-arm dumbbell row', 'dumbbell')).toBe(false);
    expect(perHand('Leg press', 'machine')).toBe(false);
  });
  it('begins from a similar lift on the same gear, lightly, else the plan, else something light', () => {
    const p = planFor(45, 'steady', 'Chest press machine', 'machine');
    const history = [workout(3, 'Leg press', 300), workout(4, 'Dumbbell bench press', 60), workout(5, 'Machine bench press', 75)];
    expect(firstTry(p, move('Chest press machine'), 0, history)).toEqual({ weightLb: 60, from: 'Machine bench press' });
    expect(firstTry(p, move('Chest press machine'), 40, [])).toEqual({ weightLb: 40, from: null });
    expect(firstTry(p, move('Chest press machine'), 0, [])).toEqual({ weightLb: 20, from: null });
    expect(firstTry(planFor(45, 'new'), move('Barbell bench press'), 0, []).weightLb).toBe(BAR_LB);
    expect(firstTry(planFor(12, 'new'), move('Barbell bench press'), 0, []).weightLb).toBe(15);
    expect(firstTry(planFor(12, 'new', 'Dumbbell curl', 'dumbbell'), move('Dumbbell curl'), 0, []).weightLb).toBe(3);
  });
});

describe('weights that exist', () => {
  it('rounds down and steps through real ones', () => {
    expect([1, 7, 9.9, 14, 15, 19, 24.9, 25].map((n) => roundDown(n, 'dumbbell'))).toEqual([2, 5, 8, 12, 15, 15, 20, 25]);
    expect([1, 7, 48, 50].map((n) => roundDown(n, 'machine'))).toEqual([5, 5, 45, 50]);
    expect([2, 5, 12, 15, 20].map((n) => notch(n, 'dumbbell', 1))).toEqual([3, 8, 15, 20, 25]);
    expect([2, 5, 15, 20, 25].map((n) => notch(n, 'dumbbell', -1))).toEqual([2, 3, 12, 15, 20]);
    expect([5, 45, 47].map((n) => notch(n, 'barbell', 1))).toEqual([10, 50, 50]);
    expect([5, 45, 47].map((n) => notch(n, 'barbell', -1))).toEqual([5, 40, 45]);
  });
});

describe('the lighter set', () => {
  it('gives a share of the estimated max', () => {
    // 100 lb for 8 with 2 left is a 133 lb max.
    const lb = (age: number, l: Lifting) => started(judgeSet(planFor(age, l), [{ weightLb: 100, reps: 8, left: 2 }])).weightLb;
    expect([lb(45, 'new'), lb(45, 'some'), lb(45, 'steady'), lb(70, 'new'), lb(70, 'steady')]).toEqual([65, 80, 90, 50, 80]);
    const s = started(judgeSet(planFor(45, 'new'), [{ weightLb: 100, reps: 8, left: 2 }]));
    expect(s.reason).toBe('About 50% of an estimated 133 lb max: the usual first step for someone new to lifting.');
    expect(started(judgeSet(planFor(70, 'new'), [{ weightLb: 100, reps: 8, left: 2 }])).reason).toContain('a little lighter for your age');
  });
  it('asks for more weight when it was too light, by no more than half', () => {
    const p = planFor(45, 'steady');
    expect(again(judgeSet(p, [{ weightLb: 100, reps: 8, left: 5 }])).weightLb).toBe(120);
    expect(again(judgeSet(p, [{ weightLb: 45, reps: 15, left: 3 }])).weightLb).toBe(65);
    expect(again(judgeSet(planFor(45, 'new'), [{ weightLb: 100, reps: 8, left: 5 }])).weightLb).toBe(110);
    expect(again(judgeSet(planFor(45, 'new', 'Dumbbell bench press', 'dumbbell'), [{ weightLb: 5, reps: 8, left: 5 }])).weightLb).toBe(8);
  });
  it('asks for less when it was too heavy, and copes with no reps at all', () => {
    const p = planFor(45, 'new');
    expect(again(judgeSet(p, [{ weightLb: 100, reps: 2, left: 0 }])).weightLb).toBe(80);
    expect(again(judgeSet(p, [{ weightLb: 100, reps: 0, left: 0 }])).weightLb).toBe(50);
    const zeros: Tried[] = Array.from({ length: MOST_TRIES }, () => ({ weightLb: 50, reps: 0, left: 0 }));
    expect(started(judgeSet(p, zeros))).toMatchObject({ weightLb: 25, reason: expect.stringContaining('too heavy') });
    expect(started(judgeSet(p, [{ weightLb: 50, reps: 8, left: 5 }, ...zeros.slice(1)])).weightLb).toBe(50);
  });
  it('always ends, within the tries allowed, at a weight that was lifted or lighter', () => {
    for (const lifting of ['new', 'some', 'steady'] as const) {
      for (const age of [19, 45, 64, 65, 90]) {
        for (const gear of ['barbell', 'dumbbell', 'machine', 'kettlebell'] as const) {
          for (const truth of [12, 40, 90, 200, 450]) {
            for (const goal of [3, 8, 10, 15, 20]) {
              const p = planFor(age, lifting, 'Bench press', gear, {}, goal);
              let w = firstTry(p, move('Bench press'), 0, []).weightLb;
              const tries: Tried[] = [];
              for (;;) {
                // Someone whose real max is `truth`, stopping at 8 reps.
                let can = 0;
                while (can < 40 && w <= truth * shareForReps(can + 1)) can++;
                const reps = Math.min(8, can);
                tries.push({ weightLb: w, reps, left: Math.min(5, can - reps) });
                const v = judgeSet(p, tries);
                if ('start' in v) {
                  const top = Math.max(...tries.filter((t) => t.reps > 0).map((t) => t.weightLb), 5);
                  expect(v.start.weightLb!).toBeLessThanOrEqual(top);
                  // Never a weight they couldn't do the planned reps with, bar the lightest there is.
                  if (v.start.weightLb! > 5) expect(v.start.weightLb!).toBeLessThanOrEqual(truth * shareForReps(p.reps) + 0.01);
                  break;
                }
                expect(tries.length).toBeLessThan(MOST_TRIES);
                w = v.again.weightLb;
              }
            }
          }
        }
      }
    }
  });
  it('fits the reps in the plan, and says when a bar is too much', () => {
    // 70% would be too heavy for sets of 20.
    const p = planFor(45, 'steady', undefined, undefined, {}, 20);
    expect(startFromMax(p, 200, true).weightLb).toBe(115);
    expect(startFromMax(p, 200, true).reason).toBe('About 58% of your 200 lb max: light enough for 20 clean reps.');
    expect(startFromMax(planFor(45, 'new'), 70, false)).toMatchObject({ weightLb: 35, note: expect.stringContaining('empty 45 lb bar') });
    expect(startFromMax(planFor(45, 'new'), 200, false).note).toBeNull();
  });
});

it('allows the empty bar when they have just done it with ease', () => {
  const p = planFor(45, 'new');
  const s = started(judgeSet(p, [{ weightLb: 45, reps: 8, left: 5 }, { weightLb: 55, reps: 8, left: 2 }]));
  expect(s).toMatchObject({ weightLb: 35, note: expect.stringContaining('empty bar is fine') });
  expect(started(judgeSet(p, [{ weightLb: 45, reps: 8, left: 1 }])).note).toContain('Use a lighter bar, or dumbbells');
});

describe('by form and feel', () => {
  const p = planFor(12, 'new', 'Goblet squat', 'dumbbell');
  it('goes up one small step at a time and starts where it is just right', () => {
    expect(again(judgeFeel(p, [{ weightLb: 5, feel: 'easy' }])).weightLb).toBe(8);
    expect(again(judgeFeel(planFor(12, 'new', 'Leg press', 'machine'), [{ weightLb: 100, feel: 'easy' }])).weightLb).toBe(110);
    expect(started(judgeFeel(p, [{ weightLb: 5, feel: 'easy' }, { weightLb: 8, feel: 'right' }]))).toMatchObject({ weightLb: 8, reps: 10, maxLb: null });
  });
  it('goes back to the clean one, or lighter', () => {
    expect(started(judgeFeel(p, [{ weightLb: 5, feel: 'easy' }, { weightLb: 8, feel: 'hard' }])).weightLb).toBe(5);
    expect(again(judgeFeel(p, [{ weightLb: 8, feel: 'hard' }])).weightLb).toBe(5);
    expect(started(judgeFeel(p, [{ weightLb: 8, feel: 'hard' }, { weightLb: 5, feel: 'easy' }])).weightLb).toBe(5);
    expect(started(judgeFeel(p, [{ weightLb: 2, feel: 'hard' }])).reason).toContain('lightest there is');
  });
  it('always ends, and never speaks of a max', () => {
    for (const a of ['easy', 'right', 'hard'] as const)
      for (const b of ['easy', 'right', 'hard'] as const)
        for (const c of ['easy', 'right', 'hard'] as const)
          for (const d of ['easy', 'right', 'hard'] as const)
            for (const gear of ['dumbbell', 'band'] as const) {
              const plan = planFor(12, 'new', 'Row', gear);
              const tries: Parameters<typeof judgeFeel>[1] = [];
              let w: number | null = gear === 'band' ? null : 10;
              let end: ReturnType<typeof judgeFeel> | null = null;
              for (const feel of [a, b, c, d]) {
                tries.push({ weightLb: w, feel });
                end = judgeFeel(plan, tries);
                if ('start' in end) break;
                w = gear === 'band' ? null : end.again.weightLb;
              }
              const s = started(end!);
              expect(s.maxLb).toBeNull();
              expect(s.reason).not.toMatch(/max/i);
              if (gear === 'band') expect(s.weightLb).toBeNull();
            }
  });
});

describe('with no weight', () => {
  const p = startPlan(move('Push-up', null), aged(45), 'new', 'body', NOW);
  it('keeps a few reps in hand', () => {
    expect(p.path).toBe('reps');
    expect(startFromReps(p, 'Push-up', 8, 2)).toMatchObject({ weightLb: null, reps: 7, note: null });
    expect(startFromReps(p, 'Push-up', 2, 1)).toMatchObject({ reps: 1, note: expect.stringContaining('hands higher') });
    expect(startFromReps(p, 'Push-up', 0, 0).reps).toBe(1);
    expect(startFromReps(p, 'Push-up', 20, 5)).toMatchObject({ reps: 10, note: expect.stringContaining('slowly') });
  });
});

describe('a real one-rep max', () => {
  const p = planFor(45, 'steady');
  it('warms up at half, 70% and 85%, and starts just under the guess', () => {
    expect(maxWarmUps(p, 200).map((s) => s.weightLb)).toEqual([100, 140, 170]);
    expect(firstSingle(p, 200)).toBe(190);
    // Never less than the bar itself.
    expect(maxWarmUps(p, 60).map((s) => s.weightLb)).toEqual([45, 45, 50]);
  });
  it('goes up while they go up, and stops at the best one', () => {
    const run = (truth: number, plan = p) => {
      const singles: Single[] = [];
      let w = firstSingle(plan, 200);
      for (;;) {
        singles.push({ weightLb: w, made: w <= truth });
        const v = judgeSingles(plan, singles);
        if ('maxLb' in v) return { max: v.maxLb, lifts: singles.length };
        w = v.nextLb;
      }
    };
    expect(run(197)).toEqual({ max: 195, lifts: 3 });
    expect(run(187)).toEqual({ max: 185, lifts: 2 });
    expect(run(400)).toEqual({ max: 205, lifts: MOST_SINGLES });
    expect(run(100)).toEqual({ max: null, lifts: MOST_SINGLES });
    expect(run(400, planFor(45, 'steady', 'Barbell back squat')).max).toBe(220);
  });
  it('starts at a share of it', () => {
    expect(startFromMax(p, 200, true)).toMatchObject({ weightLb: 140, reps: 10, reason: 'About 70% of your 200 lb max: in the usual range for starting a lift.' });
    expect(startFromMax(planFor(70, 'steady'), 200, true).weightLb).toBe(120);
  });
});

describe('afterwards', () => {
  it('says how to go up in steps the app really takes', () => {
    const p = planFor(45, 'new');
    expect(movingUp(p, aged(45, { experience: 'new' }), 'Barbell bench press', startFromMax(p, 200, false))).toContain('add about 5 lb');
  });
  it('stops saying the old first weight once another is in its place', () => {
    const idea = { weightLb: 20, change: 'start' };
    expect(startsAt(idea, [{ weightLb: 20 }, { weightLb: 25 }])).toBe(true);
    expect(startsAt(idea, [{ weightLb: 45 }])).toBe(false);
    expect(startsAt({ weightLb: 0, change: 'start' }, [{ weightLb: 45 }])).toBe(false);
    expect(startsAt({ weightLb: null, change: 'start' }, [{ weightLb: null }])).toBe(true);
    expect(startsAt({ weightLb: 20, change: 'up' }, [{ weightLb: 45 }])).toBe(true);
  });
});
