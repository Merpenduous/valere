import { describe, expect, it, jest } from '@jest/globals';

import { cleanPlanCardio, fromForm, planCardioDetail, planCardioLabel, planGoal, startForm } from '../cardio';
import { cardioEntriesOf, type DayLog } from '../day-log';
import { buildProgressIndex, cardioProgress } from '../exercise-progress';
import { planToKeep, sameWorkouts } from '../keep-plan';
import { isRunOnlyDay, isValidPlan, scheduleDays } from '../plan';
import { afterRemoval, canAddCardio, canRemoveCardio, cardioInOrder, extraCardio, goalForm, goalFrom, nextExtra, saveCardio, withCardio } from '../plan-cardio';
import { stripRuns, withRuns } from '../run-plan';
import type { CardioEntry, OnboardingAnswers, PlanCardio, PlanDay, PlanRun, WeeklyPlan, WorkoutSession } from '../types';

const lift = { name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' };
const valBike: PlanCardio = { machine: 'bike', name: 'Easy bike', minutes: 12, inclinePct: null, cue: 'Easy enough to talk.' };
const mine: PlanCardio = { machine: 'treadmill', name: 'Treadmill', minutes: 20, inclinePct: 4, cue: '', own: true };
const day = (dow: number, cardio?: PlanCardio[], exercises = [lift]): PlanDay => ({ id: `day-${dow}`, dayOfWeek: dow, title: 'Full body A', exercises, ...(cardio ? { cardio } : {}) });
const plan = (days: PlanDay[]): WeeklyPlan => ({ weekStart: '2026-12-28', rationale: 'x', source: 'ai', days });
const session = (cardio: CardioEntry[], startedAt = '2026-12-21T18:00:00.000Z', more: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: startedAt, userId: 'me', loggedBy: 'me', planDayId: null, title: 'x', startedAt, finishedAt: startedAt, sets: [], cardio, ...more,
});
const easy: PlanRun = { kind: 'easy', blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1200 }] }], week: 1, of: 8 };

describe('changing the cardio in a workout', () => {
  it('adds, changes and takes out cardio without touching a lift or another day', () => {
    const before = plan([day(0, [valBike]), day(2)]);
    const added = withCardio(before, 'day-0', null, mine);
    expect(added.days[0].cardio).toEqual([valBike, mine]);
    expect(added.days[0].exercises).toBe(before.days[0].exercises);
    expect(added.days[1]).toBe(before.days[1]);
    expect(withCardio(added, 'day-0', 0, { ...valBike, minutes: 15 }).days[0].cardio?.map((c) => c.minutes)).toEqual([15, 20]);
    const gone = withCardio(before, 'day-0', 0, null);
    expect('cardio' in gone.days[0]).toBe(false);
    expect(isValidPlan(gone)).toBe(true);
  });

  it('reads the plan again before saving, and keeps what changed in between', async () => {
    const opened = day(0, [valBike]);
    const swapped = plan([{ ...opened, exercises: [{ ...lift, name: 'Box squat' }] }]);
    const store = { getPlan: async () => swapped, savePlan: jest.fn(async (_: WeeklyPlan) => undefined) };
    const saved = await saveCardio(store, opened, null, mine);
    expect(saved.days[0].exercises[0].name).toBe('Box squat');
    expect(store.savePlan).toHaveBeenCalledWith(saved);
  });

  it('saves nothing when that cardio is no longer there', async () => {
    const store = { getPlan: async () => plan([day(0)]), savePlan: jest.fn(async (_: WeeklyPlan) => undefined) };
    await expect(saveCardio(store, day(0, [valBike]), 0, mine)).rejects.toThrow('changed');
    expect(store.savePlan).not.toHaveBeenCalled();
  });

  it('holds three, keeps the last thing in a workout, and leaves run days to the running program', () => {
    expect(canAddCardio(day(0, [mine, mine, mine]))).toBe(false);
    expect(canAddCardio(day(0))).toBe(true);
    expect(canAddCardio(day(0, [{ ...mine, run: easy }], []))).toBe(false);
    expect(canRemoveCardio(day(0, [mine], []))).toBe(false);
    expect(canRemoveCardio(day(0, [mine]))).toBe(true);
  });

  it('puts cardio before the lifts when asked, and runs always after', () => {
    const o = cardioInOrder(day(0, [valBike, { ...mine, first: true }]));
    expect(o.before.map((x) => x.i)).toEqual([1]);
    expect(o.after.map((x) => x.i)).toEqual([0]);
  });
});

describe('the goal that is typed', () => {
  const form = { machine: 'treadmill' as const, time: '20', distance: '', incline: '4', first: false };
  it('takes a time, a distance, or both', () => {
    expect(goalFrom(form)).toEqual({ item: mine });
    expect(goalFrom({ ...form, time: '', distance: '2.5' })).toMatchObject({ item: { minutes: 0, distance: 2.5 } });
    expect(goalFrom({ ...form, time: '', distance: '' })).toHaveProperty('error');
    expect(goalFrom({ ...form, time: '500' })).toHaveProperty('error');
    expect(goalFrom({ ...form, incline: '90' })).toHaveProperty('error');
  });
  it('keeps Val’s name and tip on the same machine, and drops a distance the machine has no box for', () => {
    expect(goalFrom({ ...goalForm(valBike), time: '30' }, valBike)).toMatchObject({ item: { name: 'Easy bike', cue: valBike.cue, minutes: 30, own: true } });
    expect(goalFrom({ ...goalForm(valBike), machine: 'stairs', distance: '3' }, valBike)).toEqual({ item: { machine: 'stairs', name: 'Stair climber', minutes: 12, inclinePct: null, cue: '', own: true } });
  });
  it('is kept by the plan’s own checks, and says itself plainly', () => {
    const far: PlanCardio = { ...mine, minutes: 0, distance: 2.5, first: true };
    expect(cleanPlanCardio([far, valBike])).toEqual([far, valBike]);
    expect(cleanPlanCardio([{ ...mine, minutes: 0 }])).toEqual([]);
    expect(planGoal(far)).toBe('2.5 mi');
    expect(planCardioLabel(mine)).toBe('20 min · 4% incline');
    expect(planCardioDetail(valBike)).toBe('Bike');
  });
});

describe('what a cardio row opens with', () => {
  const entry: CardioEntry = { machine: 'treadmill', durationSec: 1500, distance: 1.4, inclinePct: 5, avgHeartRate: 138, calories: 180 };
  it('fills in last time’s time, distance and incline, and leaves heart rate empty', () => {
    const f = startForm(mine, [session([entry])]);
    expect(f).toEqual({ machine: 'treadmill', time: '25', values: { distance: '1.4', inclinePct: '5' } });
  });
  it('starts at the plan the first time, and never from a run', () => {
    const run: CardioEntry = { ...entry, run: { kind: 'easy', source: 'manual' } };
    expect(startForm(mine, [session([run])])).toEqual({ machine: 'treadmill', time: '20', values: { inclinePct: '4' } });
  });
  it('saves incline and heart rate together with time and distance', () => {
    const f = startForm(mine, [session([entry])]);
    expect(fromForm({ ...f, values: { ...f.values, inclinePct: '6', avgHeartRate: '141' } })).toEqual({ entry: { machine: 'treadmill', durationSec: 1500, distance: 1.4, inclinePct: 6, avgHeartRate: 141 } });
  });
});

describe('cardio for today only', () => {
  const log = (cardio: DayLog['cardio']): DayLog => ({ v: 1, date: '2026-12-28', dayId: 'day-0', title: 'x', userId: 'me', name: 'You', sessionId: 's', startedAt: '', flow: null, cardio, unsaved: true, savedAt: '' });
  const f = (time: string) => ({ machine: 'bike' as const, time, values: {} });
  it('is kept clear of the plan’s own, and saved with the workout', () => {
    expect(nextExtra(log({ 0: f('12') }))).toBe(100);
    expect(nextExtra(log({ 0: f('12'), 100: f('5') }))).toBe(101);
    const l = log({ 0: f('12'), 100: f('5') });
    expect(extraCardio(day(0, [valBike]), l, null)).toEqual([{ index: 100, entry: { machine: 'bike', durationSec: 300 } }]);
    expect(cardioEntriesOf(l)).toHaveLength(2);
  });
  it('is told apart from the plan’s in a saved workout', () => {
    const [a, b] = [{ machine: 'bike' as const, durationSec: 720 }, { machine: 'rower' as const, durationSec: 300 }];
    expect(extraCardio(day(0, [valBike]), null, session([a, b]))).toEqual([{ index: null, entry: b }]);
  });
  it('keeps what is done when its place on the plan goes', () => {
    const l = afterRemoval(log({ 0: f('1'), 1: f('2'), 2: f('3'), 100: f('4') }), 1);
    expect(l.cardio).toEqual({ 0: f('1'), 1: f('3'), 100: f('4'), 101: f('2') });
  });
});

describe('next to everything else that changes a plan', () => {
  const answers = { runner: { goal: '5k', ability: 'run_15min', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-12-28', step: 0, stepWeek: '2026-12-28' }, daysPerWeek: 2 } as unknown as OnboardingAnswers;
  it('stays when the running program sets out a week, while Val’s own finisher still comes off', () => {
    const out = withRuns(plan([day(0, [valBike, mine]), day(3)]), [easy], answers).plan;
    expect(out.days.find((d) => d.id === 'day-0')?.cardio?.filter((c) => !c.run)).toEqual([mine]);
    expect(stripRuns(out).days.find((d) => d.id === 'day-0')?.cardio).toEqual([mine]);
  });
  it('a cardio workout that a run joins is still a workout', () => {
    const d = day(1, [mine, { ...mine, run: easy }], []);
    expect(isRunOnlyDay(d)).toBe(false);
    expect(scheduleDays(plan([d]))).toHaveLength(1);
  });
  it('makes a saved copy a different plan, and is in the copy', () => {
    const [a, b] = [plan([day(0)]), plan([day(0, [mine])])];
    expect(sameWorkouts(a, b)).toBe(false);
    expect(sameWorkouts(b, plan([day(0, [{ ...mine }])]))).toBe(true);
    expect(planToKeep(b).days[0].cardio).toEqual([mine]);
    // A runner's plan has had Val's cardio taken off, which does not make it another plan.
    expect(sameWorkouts(plan([day(0, [valBike])]), plan([day(0, [{ ...mine, own: undefined, run: easy }])]))).toBe(true);
  });
});

it('Progress shows the treadmill’s latest incline and heart rate, and older entries without them are fine', () => {
  const list = [
    session([{ machine: 'treadmill', durationSec: 1200 }], '2026-12-07T18:00:00.000Z'),
    session([{ machine: 'treadmill', durationSec: 1200, inclinePct: 4, avgHeartRate: 145 }], '2026-12-14T18:00:00.000Z'),
    session([{ machine: 'treadmill', durationSec: 1300, inclinePct: 6 }], '2026-12-21T18:00:00.000Z'),
  ];
  const p = cardioProgress(buildProgressIndex(list), 'cardio:treadmill', new Date('2026-12-28T18:00:00.000Z'));
  expect(p?.incline).toMatchObject({ value: 6, before: 4 });
  expect(p?.heartRate).toMatchObject({ value: 145, before: null, at: '2026-12-14T18:00:00.000Z' });
  expect(cardioProgress(buildProgressIndex(list.slice(0, 1)), 'cardio:treadmill', new Date('2026-12-28T18:00:00.000Z'))).toMatchObject({ incline: null, heartRate: null });
});
