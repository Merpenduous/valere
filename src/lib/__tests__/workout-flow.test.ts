import { describe, expect, it } from '@jest/globals';

import { alternativesFor, swapAnswersFrom } from '../plan';
import { shortMoves } from '../short-workout';
import type { PlanDay, PlanExercise } from '../types';
import {
  addSet,
  canDoLater,
  canShorten,
  canSwap,
  doLater,
  effortAsk,
  goTo,
  loggedSets,
  planNowUses,
  setEffort,
  setLabel,
  setReps,
  setsDone,
  setsLeft,
  setWeight,
  startFlow,
  swapMove,
  toFull,
  toggleSet,
  toShort,
  typedAmount,
  type WorkoutFlow,
} from '../workout-flow';

const move = (name: string, startWeightLb: number | null = 20, sets = 3): PlanExercise => ({ name, sets, reps: 10, startWeightLb, cue: '' });
const day: PlanDay = {
  id: 'day-0',
  dayOfWeek: 0,
  title: 'Full body A',
  exercises: [move('Goblet squat'), move('Dumbbell bench press', 15), move('Seated cable row', 40), move('Glute bridge', null), move('Plank', null)],
};
const load = (e: PlanExercise) => ({ weightLb: e.startWeightLb, reps: e.reps });
const start = () => startFlow(day, load);
const names = (f: WorkoutFlow) => f.items.map((i) => i.exercise.name);
const tick = (f: WorkoutFlow, ...rows: number[]) => rows.reduce(toggleSet, f);

describe('sets', () => {
  it('carries a new weight to the later sets that are not done, and never the reps', () => {
    let f = tick(start(), 2);
    f = setWeight(f, 0, 25);
    f = setReps(f, 0, 8);
    expect(f.items[0].rows).toEqual([
      { weightLb: 25, reps: 8, done: false },
      { weightLb: 25, reps: 10, done: false },
      { weightLb: 20, reps: 10, done: true },
    ]);
    // Earlier sets are left alone, and the other moves too.
    f = setWeight(f, 1, 30);
    expect(f.items[0].rows.map((r) => r.weightLb)).toEqual([25, 30, 20]);
    expect(f.items[1].rows[0].weightLb).toBe(15);
  });
  it('takes a tick back', () => {
    expect(setsDone(tick(start(), 0, 0))).toBe(0);
  });
  it('adds a set like the last one, not done', () => {
    expect(addSet(tick(start(), 0, 1, 2)).items[0].rows[3]).toEqual({ weightLb: 20, reps: 10, done: false });
  });
  it('reads typed numbers', () => {
    expect(typedAmount('22,5', 'weight')).toBe(22.5);
    expect(typedAmount(' 100 ', 'weight')).toBe(100);
    expect(typedAmount('12.', 'weight')).toBe(12);
    expect(typedAmount('12', 'count')).toBe(12);
    for (const bad of ['', '.', 'abc', '-5', '1e3', '2001']) expect(typedAmount(bad, 'weight')).toBeNull();
    for (const bad of ['', '8.5', '501']) expect(typedAmount(bad, 'count')).toBeNull();
  });
  it('says a set in plain words', () => {
    expect(setLabel({ weightLb: 20, reps: 10 })).toBe('20 lb × 10');
    expect(setLabel({ weightLb: null, reps: 1 })).toBe('1 rep');
    expect(setLabel({ weightLb: 0, reps: 30 }, true)).toBe('30 seconds');
  });
});

describe('asking how hard it was', () => {
  it('stands out once every set is ticked, and goes quiet when answered', () => {
    let f = start();
    expect(effortAsk(f.items[0])).toBe('none');
    f = tick(f, 0, 1);
    expect(effortAsk(f.items[0])).toBe('early');
    f = tick(f, 2);
    expect(effortAsk(f.items[0])).toBe('now');
    f = setEffort(f, 'right');
    expect(effortAsk(f.items[0])).toBe('answered');
    expect(loggedSets(f).map((s) => s.effort)).toEqual(['right', 'right', 'right']);
  });
});

describe('swapping a move', () => {
  const legPress = move('Leg press', 90);
  it('replaces a move with nothing ticked', () => {
    const f = swapMove(start(), legPress, load);
    expect(names(f)).toEqual(['Leg press', 'Dumbbell bench press', 'Seated cable row', 'Glute bridge', 'Plank']);
    expect(f.items[0].rows).toEqual(Array(3).fill({ weightLb: 90, reps: 10, done: false }));
    expect(f.items[0].from?.name).toBe('Goblet squat');
    expect(f.index).toBe(0);
  });
  it('keeps ticked sets under the old name and does the rest on the new move', () => {
    let f = swapMove(tick(start(), 0, 1), legPress, load);
    expect(names(f).slice(0, 2)).toEqual(['Goblet squat', 'Leg press']);
    expect(f.index).toBe(1);
    expect(f.items[1].rows).toHaveLength(1);
    f = tick(f, 0);
    expect(loggedSets(f)).toEqual([
      { exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10, effort: null },
      { exercise: 'Goblet squat', setIndex: 1, weightLb: 20, reps: 10, effort: null },
      { exercise: 'Leg press', setIndex: 0, weightLb: 90, reps: 10, effort: null },
    ]);
  });
  it('can be taken back, with or without ticked sets', () => {
    const clean = swapMove(start(), legPress, load);
    const undone = swapMove(clean, clean.items[0].from!, load);
    expect(undone).toEqual(start());

    const some = swapMove(tick(start(), 0), legPress, load);
    const back = swapMove(some, some.items[1].from!, load);
    expect(names(back)).toEqual(names(start()));
    expect(back.index).toBe(0);
    expect(back.items[0].rows.map((r) => r.done)).toEqual([true, false, false]);
  });
  it('keeps every ticked set when going back after some were done on the new move', () => {
    const some = tick(swapMove(tick(start(), 0), legPress, load), 0);
    const back = swapMove(some, some.items[1].from!, load);
    expect(names(back).slice(0, 2)).toEqual(['Goblet squat', 'Leg press']);
    expect(back.index).toBe(0);
    expect(setsDone(back)).toBe(2);
    expect(back.items[0].rows).toHaveLength(2);
  });
  it('remembers the plan’s own move through a second swap', () => {
    const f = swapMove(swapMove(start(), legPress, load), move('Hack squat'), load);
    expect(names(f)[0]).toBe('Hack squat');
    expect(f.items[0].from?.name).toBe('Goblet squat');
  });
  it('does nothing when every set is done', () => {
    const f = tick(start(), 0, 1, 2);
    expect(canSwap(f)).toBe(false);
    expect(swapMove(f, legPress, load)).toBe(f);
  });
  it('follows the plan when the swap is made for good', () => {
    const f = planNowUses(swapMove(start(), legPress, load), 0, 'Leg press');
    expect(f.planNames[0]).toBe('Leg press');
    expect(f.items[0].from).toBeUndefined();
    expect(f.items[0].rows).toHaveLength(3);
  });
});

describe('alternativesFor', () => {
  const squat = day.exercises[0];
  it('gives a few different moves, none already in the day and none that hit a sore spot', () => {
    const found = alternativesFor(squat, day, { equipment: 'gym', limitations: [] });
    expect(found.length).toBeGreaterThan(1);
    expect(found.length).toBeLessThanOrEqual(3);
    expect(new Set(found.map((f) => f.name)).size).toBe(found.length);
    for (const f of found) expect(day.exercises.map((e) => e.name)).not.toContain(f.name);
    const sore = alternativesFor(squat, day, { equipment: 'gym', limitations: ['knees'] }).map((f) => f.name);
    expect(sore).not.toContain('Bodyweight squat');
    expect(sore).toContain('Chair squat');
  });
  it('is empty when nothing fits', () => {
    expect(alternativesFor(move('Zorbing'), day, { equipment: 'gym', limitations: [] })).toEqual([]);
  });
  it('falls back to shared sore spots, and to no offer when even those are unknown', () => {
    expect(swapAnswersFrom({ equipment: 'dumbbells', limitations: ['back'] }, null)?.equipment).toBe('dumbbells');
    expect(swapAnswersFrom(null, { limitations: ['knees'] })).toEqual({ equipment: 'gym', limitations: ['knees'] });
    expect(swapAnswersFrom(null, {})).toBeNull();
    expect(swapAnswersFrom(null, null)).toBeNull();
  });
});

describe('doing a move later', () => {
  it('puts it last with its ticked sets, and shows the next one', () => {
    const f = doLater(tick(start(), 0));
    expect(names(f)).toEqual(['Dumbbell bench press', 'Seated cable row', 'Glute bridge', 'Plank', 'Goblet squat']);
    expect(f.index).toBe(0);
    expect(f.items[4].rows[0].done).toBe(true);
  });
  it('is not offered on the last move or a finished one', () => {
    expect(canDoLater(goTo(start(), 4))).toBe(false);
    expect(canDoLater(tick(start(), 0, 1, 2))).toBe(false);
  });
});

describe('the short version', () => {
  it('covers legs, push, pull and core, in the day’s order', () => {
    expect(shortMoves(day.exercises)).toEqual([0, 1, 2, 4]);
    expect(shortMoves([move('Plank'), move('Lat pulldown'), move('Seated dumbbell shoulder press'), move('Step-up'), move('Dead bug')])).toEqual([0, 1, 2, 3]);
  });
  it('fills up with whatever comes next, and copes with moves it does not know', () => {
    expect(shortMoves([move('Goblet squat'), move('Romanian deadlift'), move('Zorbing'), move('Step-up'), move('Leg press')])).toEqual([0, 1, 2, 3]);
    expect(shortMoves([move('Zorbing')])).toEqual([0]);
  });
  it('is one set each with the same target', () => {
    const f = toShort(start());
    expect(f.short).toBe(true);
    expect(names(f)).toEqual(['Goblet squat', 'Dumbbell bench press', 'Seated cable row', 'Plank']);
    expect(f.items.every((i) => i.rows.length === 1 && i.rows[0].reps === 10)).toBe(true);
  });
  it('keeps ticked sets when switching part-way, and moves on to what is left', () => {
    const f = toShort(tick(start(), 0, 1));
    expect(setsDone(f)).toBe(2);
    expect(f.items[0].rows).toHaveLength(2);
    expect(f.index).toBe(1);
    expect(setsLeft(f)).toBe(3);
  });
  it('keeps a started move it would not have picked', () => {
    const f = toShort(tick(goTo(start(), 3), 0));
    // The glute bridge covers the legs.
    expect(names(f)).toEqual(['Dumbbell bench press', 'Seated cable row', 'Glute bridge', 'Plank']);
    expect(setsDone(f)).toBe(1);
  });
  it('is offered only near the start, and only when it is shorter', () => {
    expect(canShorten(start())).toBe(true);
    expect(canShorten(tick(start(), 0, 1, 2))).toBe(true);
    expect(canShorten(tick(goTo(tick(start(), 0, 1, 2), 1), 0))).toBe(false);
    expect(canShorten(toShort(start()))).toBe(false);
    expect(canShorten(startFlow({ exercises: [move('Goblet squat', 20, 1)] }, load))).toBe(false);
  });
  it('goes back to the full workout with nothing lost', () => {
    const f = toFull(tick(toShort(start()), 0), start().items);
    expect(f.short).toBe(false);
    expect(setsDone(f)).toBe(1);
    expect(setsDone(f) + setsLeft(f)).toBe(15);
    expect(names(f)).toEqual(['Goblet squat', 'Dumbbell bench press', 'Seated cable row', 'Plank', 'Glute bridge']);
  });
  it('goes back to the full workout after a swap without asking for the old move again', () => {
    const swapped = toShort(swapMove(tick(start(), 0), move('Leg press', 90), load));
    const f = toFull(swapped, start().items);
    const legs = f.items.filter((i) => i.slot === 0);
    expect(legs.reduce((n, i) => n + i.rows.length, 0)).toBe(3);
    expect(setsDone(f) + setsLeft(f)).toBe(15);
  });
});
