import { describe, expect, it } from '@jest/globals';

import { type CoachProfile, lastTwoFeltBad, suggestLoad } from '../coach';
import type { Effort, WorkoutFeel, WorkoutSession } from '../types';

const now = new Date(2026, 10, 27, 12, 0);
const LIFT = 'Goblet squat';
const plan = { startWeightLb: 20, reps: 10 };
const adult: CoachProfile = { birthYear: 1990, experience: 'tried' };

/** A finished workout `daysAgo` before `from`, by the calendar, with one exercise in it. */
function at(daysAgo: number, weightLb: number | null, reps: number[], effort: Effort | null = 'right', opts: { exercise?: string; feel?: WorkoutFeel; from?: Date; hour?: number } = {}): WorkoutSession {
  const from = opts.from ?? now;
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() - daysAgo, opts.hour ?? 9, 0).toISOString();
  return {
    id: `${d}-${opts.exercise ?? LIFT}`,
    userId: 'u',
    loggedBy: 'u',
    planDayId: null,
    title: 'W',
    startedAt: d,
    finishedAt: d,
    sets: reps.map((r, i) => ({ exercise: opts.exercise ?? LIFT, setIndex: i, weightLb, reps: r, effort })),
    ...(opts.feel ? { feel: opts.feel } : {}),
  };
}
const full = [10, 10, 10];
const load = (sessions: WorkoutSession[], profile: CoachProfile | null = adult, when = now) => suggestLoad(sessions, LIFT, plan, profile, when);

describe('the first time back after a break', () => {
  it('never adds weight from day 10 on, however easy the last time was', () => {
    expect(load([at(9, 40, full, 'easy')])).toMatchObject({ change: 'up', weightLb: 45 });
    for (const days of [10, 14, 20]) {
      for (const effort of ['easy', 'right', null] as const) {
        const s = load([at(days, 40, full, effort)]);
        expect(s).toMatchObject({ change: 'comeback', weightLb: 40, reps: 10 });
        expect(s.reason).toBe(`Welcome back. It has been ${days} days, so stay at 40 lb and see how it feels.`);
      }
    }
  });

  it('is about 10% lighter from three weeks and about 20% from six', () => {
    expect(load([at(21, 100, full)]).weightLb).toBe(90);
    expect(load([at(41, 100, full)]).weightLb).toBe(90);
    expect(load([at(42, 100, full)]).weightLb).toBe(80);
    expect(load([at(400, 100, full)]).weightLb).toBe(80);
    const s = load([at(35, 20, full)]);
    expect(s.weightLb).toBe(17.5);
    expect(s.reason).toBe('Welcome back. It has been 5 weeks, so start at 17.5 lb and see how it feels.');
    expect(s.plan).toBe('If it feels good, Val brings you back up to 20 lb over the next few workouts.');
  });

  it('says how long it was in plain words', () => {
    expect(load([at(62, 40, full)]).reason).toContain('8 weeks');
    expect(load([at(95, 40, full)]).reason).toContain('3 months');
    expect(load([at(800, 40, full)]).reason).toContain('more than a year');
  });

  it('never goes under 2.5 lb and never above the last weight', () => {
    expect(load([at(60, 2.5, full)]).weightLb).toBe(2.5);
    // An odd weight that is only held is not rounded off, up or down.
    expect(load([at(12, 44, full)]).weightLb).toBe(44);
    expect(load([at(12, 46, full)]).weightLb).toBe(46);
    expect(load([at(60, 0, full)]).weightLb).toBe(0);
  });

  it('counts calendar days, so the time of day and a clock change don’t matter', () => {
    // Late one evening to early in the morning ten dates later.
    const morning = new Date(2026, 10, 27, 6, 0);
    expect(load([at(10, 40, full, 'easy', { from: morning, hour: 23 })], adult, morning).change).toBe('comeback');
    // The US clocks go back on 1 November 2026 and forward on 14 March 2027.
    for (const day of [new Date(2026, 10, 5, 6, 0), new Date(2027, 2, 20, 6, 0)]) {
      expect(load([at(10, 40, full, 'easy', { from: day, hour: 6 })], adult, day).change).toBe('comeback');
      expect(load([at(9, 40, full, 'easy', { from: day, hour: 6 })], adult, day).change).toBe('up');
    }
  });

  it('starts no higher than the next workout would have been when they stopped on a struggle', () => {
    // Two rough ones, then two weeks off: the 10% back-off still stands.
    expect(load([at(14, 100, [8, 7, 7], 'hard'), at(17, 100, [8, 8, 8], 'hard')])).toMatchObject({ change: 'comeback', weightLb: 90 });
    // One that fell well short.
    expect(load([at(14, 100, [8, 7, 7], 'hard')])).toMatchObject({ change: 'comeback', weightLb: 90 });
    // After six weeks the longer break decides.
    expect(load([at(50, 100, [8, 7, 7], 'hard'), at(53, 100, [8, 8, 8], 'hard')]).weightLb).toBe(80);
  });

  it('reduces reps and seconds for bodyweight moves', () => {
    const push = (days: number, reps: number[], effort: Effort = 'right') => suggestLoad([at(days, null, reps, effort, { exercise: 'Push-up' })], 'Push-up', { startWeightLb: null, reps: 10 }, adult, now);
    expect(push(12, [15, 15], 'easy')).toMatchObject({ weightLb: null, reps: 15, change: 'comeback' });
    expect(push(30, [15, 15])).toMatchObject({ reps: 14, change: 'comeback' });
    expect(push(50, [15, 15])).toMatchObject({ reps: 12, change: 'comeback' });
    expect(push(50, [1])).toMatchObject({ reps: 1, change: 'comeback' });
    // Someone who had not got to the plan's reps yet is not asked for more on their first day back.
    expect(push(12, [6, 5]).reps).toBe(6);
    const plank = (days: number, sec: number) => suggestLoad([at(days, null, [sec], 'right', { exercise: 'Plank' })], 'Plank', { startWeightLb: null, reps: 30, timed: true }, adult, now);
    expect(plank(12, 42).reps).toBe(42);
    expect(plank(30, 45)).toMatchObject({ reps: 40, change: 'comeback' });
    expect(plank(50, 45)).toMatchObject({ reps: 35, change: 'comeback' });
    expect(plank(50, 45).reason).toBe('Welcome back. It has been 7 weeks, so start with 35 sec and see how it feels.');
  });
});

describe('an exercise left out while training went on', () => {
  const others = (from: number) => Array.from({ length: Math.floor(from / 3) }, (_, i) => at(1 + i * 3, 60, full, 'right', { exercise: 'Lat pulldown' }));

  it('holds, and only eases off after a long time', () => {
    const held = load([at(16, 40, full, 'easy'), ...others(16)]);
    expect(held).toMatchObject({ change: 'comeback', weightLb: 40 });
    expect(held.reason).toBe('You last did this one 16 days ago, so stay at 40 lb and see how it feels.');
    expect(load([at(30, 100, full), ...others(30)]).weightLb).toBe(100);
    expect(load([at(60, 100, full), ...others(60)]).weightLb).toBe(90);
  });

  it('still goes up for someone whose exercise comes around every two weeks', () => {
    const everyTwoWeeks = [at(14, 40, full), at(28, 40, full), ...others(28)];
    expect(load(everyTwoWeeks)).toMatchObject({ change: 'up', weightLb: 45 });
    // The same spacing with no other training is a break each time.
    expect(load(everyTwoWeeks.slice(0, 2)).change).toBe('comeback');
  });

  it('does not say they were away for weeks they trained in', () => {
    // Trained without this lift until 12 days ago.
    const s = load([at(43, 100, full), at(30, 60, full, 'right', { exercise: 'Lat pulldown' }), at(12, 60, full, 'right', { exercise: 'Lat pulldown' })]);
    expect(s.reason).toMatch(/^You last did this one 6 weeks ago/);
    // The second workout of the week back, on moves the first one did not have.
    expect(load([at(37, 100, full), at(2, 60, full, 'right', { exercise: 'Lat pulldown' })]).reason).toMatch(/^Welcome back. It has been 5 weeks/);
  });

  it('counts running as being around, but not as keeping the lift', () => {
    const runs = Array.from({ length: 10 }, (_, i) => ({ ...at(1 + i * 3, null, []), cardio: [{ machine: 'outdoor' as const, durationSec: 1800 }] }));
    expect(load([at(30, 100, full), ...runs])).toMatchObject({ weightLb: 90, reason: 'You last did this one 4 weeks ago, so start at 90 lb and see how it feels.' });
  });
});

/** Trains every `everyDays` days after a break, lifting just what Val suggests, and returns the weights. */
function comeBack(opts: { old: number; breakDays: number; profile?: CoachProfile; effort?: Effort; workouts: number; everyDays?: number; before?: WorkoutSession[]; exercise?: string }): number[] {
  const { old, breakDays, workouts, everyDays = 2, effort = 'right', profile = adult, exercise = LIFT } = opts;
  const history = opts.before ?? [at(breakDays, old, full, 'right', { exercise }), at(breakDays + 3, old, full, 'right', { exercise }), at(breakDays + 6, old, full, 'right', { exercise })];
  const out: number[] = [];
  for (let i = 0; i < workouts; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i * everyDays, 12, 0);
    const s = suggestLoad(history, exercise, plan, profile, day);
    out.push(s.weightLb as number);
    history.push(at(0, s.weightLb, Array(3).fill(s.reps), effort, { from: day, exercise }));
  }
  return out;
}

describe('the climb back', () => {
  it('is back at the old weight by the second or third workout', () => {
    expect(comeBack({ old: 100, breakDays: 30, workouts: 3 })).toEqual([90, 100, 100]);
    expect(comeBack({ old: 100, breakDays: 70, workouts: 4 })).toEqual([80, 90, 100, 100]);
    expect(comeBack({ old: 20, breakDays: 50, workouts: 3 })).toEqual([15, 17.5, 20]);
    expect(comeBack({ old: 200, breakDays: 50, workouts: 3, effort: 'easy' })).toEqual([160, 180, 200]);
  });

  it('takes small steps for someone who came back far lighter than Val asked', () => {
    expect(load([at(2, 45, full), at(40, 100, full)])).toMatchObject({ change: 'up', weightLb: 52.5 });
    expect(load([at(2, 7.5, full), at(40, 100, full)])).toMatchObject({ change: 'up', weightLb: 10 });
  });

  it('does not wait for the calendar, even for someone whose weights go up every two weeks', () => {
    expect(comeBack({ old: 100, breakDays: 50, workouts: 3, profile: { birthYear: 1955 } })).toEqual([80, 90, 100]);
  });

  it('is never slower than a brand-new lift would be', () => {
    // The same person starting this lift for the first time at the comeback weight.
    const fresh = comeBack({ old: 0, breakDays: 0, workouts: 8, before: [at(-0, 80, full)] }).slice(1);
    const back = comeBack({ old: 100, breakDays: 50, workouts: 7 });
    back.slice(1).forEach((w, i) => expect(w).toBeGreaterThanOrEqual(fresh[i]));
  });

  it('starts the clock again at the old weight, then carries on as normal', () => {
    // Back at 100 on the third workout, day 4. The next jump waits its usual 5 days from there.
    expect(comeBack({ old: 100, breakDays: 50, workouts: 7 })).toEqual([80, 90, 100, 100, 100, 110, 110]);
  });

  it('does not jump the first week back because of weight lifted before the break', () => {
    // They ignored the lighter start and lifted their old weight.
    const s = load([at(2, 100, full), at(52, 100, full), at(56, 100, full)]);
    expect(s).toMatchObject({ change: 'hold', weightLb: 100 });
  });

  it('goes on from a short break straight away', () => {
    const s = load([at(2, 40, full), at(16, 40, full)]);
    expect(s).toMatchObject({ change: 'up', weightLb: 45 });
  });

  it('waits for an answer on how it felt before climbing', () => {
    const quiet = load([at(2, 80, full, null), at(52, 100, full)]);
    expect(quiet).toMatchObject({ change: 'hold', weightLb: 80 });
    expect(quiet.reason).toMatch(/tell Val how hard it feels/);
    // Two full workouts at the weight say enough on their own.
    expect(load([at(2, 80, full, null), at(4, 80, full, null), at(52, 100, full)])).toMatchObject({ change: 'up', weightLb: 90 });
  });

  it('stops climbing when a workout is a struggle', () => {
    expect(load([at(2, 80, full, 'hard'), at(52, 100, full)])).toMatchObject({ change: 'hold', weightLb: 80 });
    expect(load([at(2, 80, [8, 7, 7]), at(52, 100, full)])).toMatchObject({ change: 'down', weightLb: 72.5 });
    // Fine now, but one since the break was hard: the normal pace decides.
    expect(load([at(1, 80, full), at(3, 80, full, 'hard'), at(52, 100, full)])).toMatchObject({ change: 'hold', weightLb: 80 });
  });

  it('aims under a weight they were struggling with before the break', () => {
    expect(load([at(2, 80, full), at(52, 100, [8, 7, 7], 'hard')])).toMatchObject({ change: 'up', weightLb: 90 });
    expect(load([at(2, 90, full), at(4, 80, full), at(52, 100, [8, 7, 7], 'hard')])).toMatchObject({ change: 'hold', weightLb: 90 });
  });

  it('does not add a rough day before the break to a rusty one after it', () => {
    const s = load([at(2, 90, [9, 9, 9], 'hard'), at(30, 100, [8, 8, 8], 'hard')]);
    expect(s).toMatchObject({ change: 'hold', weightLb: 90 });
    // Two in a row since coming back do count.
    expect(load([at(2, 90, [9, 9, 9], 'hard'), at(4, 90, [9, 9, 9], 'hard'), at(30, 100, full)])).toMatchObject({ change: 'deload', weightLb: 80 });
  });

  it('brings bodyweight reps back too', () => {
    const history = [at(50, null, [15, 15], 'right', { exercise: 'Push-up' })];
    const reps: number[] = [];
    for (let i = 0; i < 4; i++) {
      const day = new Date(2026, 10, 27 + i * 2, 12, 0);
      const s = suggestLoad(history, 'Push-up', { startWeightLb: null, reps: 10 }, adult, day);
      reps.push(s.reps);
      history.push(at(0, null, [s.reps, s.reps], 'right', { from: day, exercise: 'Push-up' }));
    }
    expect(reps).toEqual([12, 14, 15, 15]);
  });
});

describe('two answers in a row that felt bad', () => {
  const bad = { feel: 'bad' as const, exercise: 'Lat pulldown' };

  it('hold the weight where it would have gone up', () => {
    const lifts = [at(6, 40, full, 'easy')];
    expect(load(lifts).change).toBe('up');
    const s = load([...lifts, at(1, 60, full, 'right', bad), at(3, 60, full, 'right', bad)]);
    expect(s).toMatchObject({ change: 'hold', weightLb: 40 });
    expect(s.reason).toMatch(/haven’t enjoyed your workouts much lately/);
  });

  it('need to be the latest two, and both bad', () => {
    const lifts = [at(6, 40, full)];
    expect(load([...lifts, at(1, 60, full, 'right', bad)]).change).toBe('up');
    expect(load([...lifts, at(1, 60, full, 'right', { exercise: 'Lat pulldown', feel: 'good' }), at(2, 60, full, 'right', bad), at(3, 60, full, 'right', bad)]).change).toBe('up');
    // Not asked on the latest one: no reason to hold back.
    expect(load([...lifts, at(1, 60, full, 'right', { exercise: 'Lat pulldown' }), at(2, 60, full, 'right', bad), at(3, 60, full, 'right', bad)]).change).toBe('up');
  });

  it('count across the workouts in between that were not asked about', () => {
    // The finish screen asks after the 1st, 4th, 7th... so two answers are never side by side.
    const asked = [at(1, 40, full, 'right', { feel: 'bad' }), at(3, 40, full), at(5, 40, full), at(7, 40, full, 'right', { feel: 'bad' })];
    expect(load(asked)).toMatchObject({ change: 'hold', weightLb: 40 });
    expect(load([asked[0], asked[1], asked[2], { ...asked[3], feel: 'ok' }]).change).toBe('up');
    // A walk logged since does not undo it.
    const walk = { ...at(0, null, []), cardio: [{ machine: 'outdoor' as const, durationSec: 1800 }] };
    expect(lastTwoFeltBad([walk, ...asked])).toBe(true);
    expect(lastTwoFeltBad([asked[0]])).toBe(false);
  });

  it('hold a climb and bodyweight reps too, and never stop a back-off', () => {
    expect(load([at(2, 80, full, 'right', { feel: 'bad' }), at(52, 100, full, 'right', { feel: 'bad' })])).toMatchObject({ change: 'hold', weightLb: 80 });
    const push = [at(2, null, [12, 12], 'easy', { exercise: 'Push-up', feel: 'bad' }), at(5, null, [12, 12], 'easy', { exercise: 'Push-up', feel: 'bad' })];
    expect(suggestLoad(push, 'Push-up', { startWeightLb: null, reps: 10 }, adult, now)).toMatchObject({ change: 'hold', reps: 12 });
    expect(load([at(2, 50, [8, 8, 7], 'hard', { feel: 'bad' }), at(5, 50, [8, 8, 8], 'hard', { feel: 'bad' })]).change).toBe('deload');
  });
});
