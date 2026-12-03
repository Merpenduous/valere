// Regression tests for the defects an independent review found in the running
// program. Each block names the finding it covers. The last block lives whole
// programs week by week (skipping, lighter weeks, missed runs, time off, race
// dates on every weekday) and checks the safety rules hold all the way through.
import { describe, expect, it } from '@jest/globals';

import { mondayOf } from '../plan';
import { cleanPlanRun, lastWeekRuns } from '../run';
import {
  advanceKind,
  advanceRunner,
  isHardRun,
  isQualityRun,
  placeRuns,
  plannedMinutes,
  planRunWeek,
  raceDayOf,
  runLabel,
  runningMinutes,
  weekRunningMinutes,
} from '../run-program';
import type { LastWeekRuns, PlacedRun, RunModifiers, RunWeek } from '../run-program';
import type { CardioEntry, Effort, PlanRun, RunAbility, RunDetail, RunGoal, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

const START = '2026-01-05'; // a Monday

function day(iso: string, plus = 0): Date {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + plus);
  return d;
}

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const adult: RunModifiers = { birthYear: 1990, limitations: [] };
const senior: RunModifiers = { birthYear: 1966, limitations: [] };
const teen: RunModifiers = { birthYear: 2012, limitations: [] };
const knees: RunModifiers = { birthYear: 1990, limitations: ['knees'] };

function runner(over: Partial<RunnerProfile> = {}): RunnerProfile {
  return { goal: '5k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', startedOn: START, step: 0, stepWeek: START, ...over };
}

function good(planned: number, over: Partial<LastWeekRuns> = {}): LastWeekRuns {
  return { planned, completed: planned, efforts: [], longRunHard: false, weeksSinceLastRun: 0, ...over };
}

const off = (weeks: number): LastWeekRuns => ({ planned: 3, completed: 0, efforts: [], longRunHard: false, weeksSinceLastRun: weeks });

let nextId = 0;
function sess(at: Date, run: RunDetail, extra: Partial<CardioEntry> = {}): WorkoutSession {
  const startedAt = at.toISOString();
  return { id: `r${nextId++}`, userId: 'u', loggedBy: 'u', planDayId: null, title: 'Run', startedAt, finishedAt: startedAt, sets: [], cardio: [{ machine: 'outdoor', durationSec: 1800, run, ...extra }] };
}

/** A plan for the week starting `weekStart` with these runs on Monday, Wednesday, Friday, Sunday. */
function planOf(weekStart: string, runs: PlanRun[]): WeeklyPlan {
  return {
    weekStart,
    rationale: '',
    source: 'rules',
    days: runs.map((run, i) => ({ id: `day-${i * 2}`, dayOfWeek: i * 2, title: 'Run', exercises: [], cardio: [{ machine: 'outdoor' as const, name: 'Run', minutes: plannedMinutes(run), cue: '', run }] })),
  };
}

/** Log every run of a plan in full on its day, with this effort. */
function logAll(plan: WeeklyPlan, effort: Effort | null): WorkoutSession[] {
  return plan.days.map((d) => {
    const run = d.cardio![0].run!;
    return sess(day(plan.weekStart, d.dayOfWeek), { kind: run.kind, source: 'manual', effort }, { durationSec: plannedMinutes(run) * 60 });
  });
}

const labels = (w: RunWeek) => w.runs.map(runLabel);
const longest = (run: PlanRun) => Math.max(...run.blocks.flatMap((b) => b.steps.filter((s) => s.kind !== 'warmup' && s.kind !== 'cooldown' && s.kind !== 'walk').map((s) => (b.steps.some((x) => x.kind === 'walk') ? s.seconds / 60 : (b.reps * s.seconds) / 60))));

// ---------- B1 ----------

describe('B1: skipping a run/walk rung', () => {
  /** Live the ladder through the real lastWeekRuns → advanceRunner loop, every run done and logged easy. */
  function allEasy(mods: RunModifiers, weeks: number): number[] {
    let p = runner({ goal: 'first_5k', ability: 'none' });
    const sessions: WorkoutSession[] = [];
    const steps: number[] = [];
    for (let w = 0; w < weeks; w++) {
      const today = day(START, 7 * w);
      steps.push(p.step);
      const plan = planOf(mondayOf(today), planRunWeek(p, mods, today).runs);
      sessions.push(...logAll(plan, 'easy'));
      const next = day(START, 7 * (w + 1));
      p = advanceRunner(p, lastWeekRuns(sessions, plan, p.stepWeek, next, p.runsPerWeek), next, mods);
    }
    return steps;
  }

  it('never skips for a runner on the slower pace, however easy the weeks feel', () => {
    expect(allEasy({ birthYear: 1966, limitations: ['knees'] }, 7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('needs two fresh all-easy weeks after a skip before the next one', () => {
    // Skips going into weeks 2, 4 and 6, never two weeks running.
    expect(allEasy(adult, 8)).toEqual([0, 1, 3, 4, 6, 7, 9, 10]);
  });

  it('records the week of the skip on the profile', () => {
    const p = advanceRunner(runner({ goal: 'first_5k', ability: 'none', step: 1, stepWeek: '2026-01-12' }), good(3, { efforts: ['easy', 'easy', 'easy'], easyWeeks: 2 }), day(START, 14), adult);
    expect(p.step).toBe(3);
    expect(p.skippedOn).toBe('2026-01-19');
    // The streak is still running a week later, but only one week is fresh.
    const q = advanceRunner(p, good(3, { efforts: ['easy', 'easy', 'easy'], easyWeeks: 3 }), day(START, 21), adult);
    expect(q.step).toBe(4);
  });
});

// ---------- B2 ----------

describe('B2: the pace is fixed when the program starts', () => {
  const p = runner({ goal: 'first_5k', ability: 'none', startedOn: '2026-10-19', step: 10, stepWeek: '2026-12-28' });
  const born2011: RunModifiers = { birthYear: 2011, limitations: [] };

  it('does not move the runner when a birthday crosses the age line', () => {
    expect(labels(planRunWeek(p, born2011, day('2026-12-28')))).toEqual(Array(3).fill('Run 7 min, walk 2 min × 3'));
    const next = advanceRunner(p, good(3), day('2027-01-04'), born2011);
    expect(next.step).toBe(11);
    // Two weeks on each rung: step 11 is the second week of the same rung.
    expect(labels(planRunWeek(next, born2011, day('2027-01-04')))).toEqual(Array(3).fill('Run 7 min, walk 2 min × 3'));
    expect(next.slow).toBe(true);
  });

  it('reads a profile saved before the pace was stored from its start date, not from today', () => {
    expect(labels(planRunWeek(p, born2011, day('2027-06-07')))).toEqual(labels(planRunWeek(p, born2011, day('2026-12-28'))));
  });

  it('does not move the runner when a limitation is added or removed', () => {
    const slow = advanceRunner(runner({ goal: 'first_5k', ability: 'none', step: 5, stepWeek: START }), good(3), day(START, 7), knees);
    expect(labels(planRunWeek(slow, adult, day(START, 7)))).toEqual(labels(planRunWeek(slow, knees, day(START, 7))));
    const quick = advanceRunner(runner({ goal: 'first_5k', ability: 'none', step: 5, stepWeek: START }), good(3), day(START, 7), adult);
    expect(labels(planRunWeek(quick, knees, day(START, 7)))).toEqual(labels(planRunWeek(quick, adult, day(START, 7))));
  });
});

// ---------- S1 ----------

/** Place a week the way the plan does: with the week's limits and last week's last hard day. */
function place(p: RunnerProfile, wk: RunWeek, prevHardDay: number | null): PlacedRun[] {
  return placeRuns([], wk.runs, [], p.longRunDay ?? 5, { raceDay: wk.raceWeek ? raceDayOf(p) : null, prevHardDay, ...wk.limits }).placed;
}

const lastHard = (placed: PlacedRun[]): number | null => {
  const hard = placed.filter((x) => isHardRun(x.run.kind)).map((x) => x.dayOfWeek);
  return hard.length ? Math.max(...hard) : null;
};

describe('S1: hard days near race day and across the week boundary', () => {
  it('keeps the long run at least 4 days before a Monday half marathon', () => {
    const p = runner({ goal: 'half', ability: 'run_60min', longRunDay: 6, raceDate: '2026-03-30', step: 9, stepWeek: '2026-03-23' });
    const wk = planRunWeek(p, adult, day('2026-03-23'));
    const long = place(p, wk, null).find((x) => x.run.kind === 'long');
    expect(long).toBeDefined();
    expect(7 - long!.dayOfWeek + 0).toBeGreaterThanOrEqual(4);
  });

  it('shortens and moves the last long run before a Tuesday 10K', () => {
    const p = runner({ goal: '10k', ability: 'run_60min', longRunDay: 6, raceDate: '2026-03-31', step: 8, stepWeek: '2026-03-23' });
    const full = planRunWeek({ ...p, raceDate: '2026-09-05' }, adult, day('2026-03-23'));
    const wk = planRunWeek(p, adult, day('2026-03-23'));
    const long = place(p, wk, null).find((x) => x.run.kind === 'long');
    expect(7 - long!.dayOfWeek + 1).toBeGreaterThanOrEqual(4);
    const fullLong = Math.max(...full.runs.filter((r) => r.kind === 'long').map(runningMinutes));
    expect(runningMinutes(long!.run)).toBeLessThanOrEqual(Math.round(fullLong * 0.75));
  });

  it('does not put a hard run on Monday after a hard Sunday', () => {
    const p = runner({ goal: '10k', ability: 'run_60min', longRunDay: 0, step: 5 });
    const wk = planRunWeek(p, adult, day(START));
    const placed = place(p, wk, 6);
    expect(placed.filter((x) => isHardRun(x.run.kind)).map((x) => x.dayOfWeek)).not.toContain(0);
  });

  it('starts the week after a race easy: nothing hard, and well under a normal week', () => {
    // Race on Sunday 2026-03-01, long-run day Monday.
    const p = runner({ goal: '10k', ability: 'run_60min', longRunDay: 0, raceDate: '2026-03-01', step: 8, stepWeek: '2026-03-02' });
    const wk = planRunWeek(p, adult, day('2026-03-02'));
    expect(wk.phase).toBe('maintain');
    expect(wk.runs.some((r) => isHardRun(r.kind))).toBe(false);
    const normal = planRunWeek({ ...p, stepWeek: '2026-03-09' }, adult, day('2026-03-09'));
    expect(weekRunningMinutes(wk.runs)).toBeLessThan(weekRunningMinutes(normal.runs));
  });
});

// ---------- S2 ----------

describe('S2: what counts as a run done', () => {
  const p = runner({ goal: '10k', ability: 'run_60min', step: 5, stepWeek: '2026-02-09' });
  const wk = planRunWeek(p, adult, day('2026-02-09'));
  const plan = planOf('2026-02-09', wk.runs);
  const now = day('2026-02-16');

  it('does not count abandoned one-minute timer runs', () => {
    const tiny = [0, 2, 4].map((i) => sess(day('2026-02-09', i), { kind: 'free', source: 'timer', stepsDone: 1, stepsTotal: 9, effort: 'easy' }, { durationSec: 60 }));
    const last = lastWeekRuns(tiny, plan, '2026-02-09', now, 3);
    expect(last.planned).toBe(3);
    expect(last.completed).toBe(0);
    expect(advanceKind(last)).toBe('repeat');
  });

  it('counts a run that covered most of the plan, by time or by timer steps', () => {
    const sessions = [
      sess(day('2026-02-09', 0), { kind: 'easy', source: 'manual' }, { durationSec: plannedMinutes(wk.runs[0]) * 60 * 0.7 }),
      sess(day('2026-02-09', 2), { kind: wk.runs[1].kind, source: 'timer', stepsDone: 7, stepsTotal: 9 }, { durationSec: 1500 }),
      sess(day('2026-02-09', 4), { kind: 'long', source: 'timer', stepsDone: 1, stepsTotal: 3 }, { durationSec: 900 }),
    ];
    const last = lastWeekRuns(sessions, plan, '2026-02-09', now, 3);
    // The long run was stopped after the warm-up walk and ten minutes of running.
    expect(last.completed).toBe(2);
    // A three-step run stopped one minute before the end of its running has only one step finished, and still counts.
    const nearly = sess(day('2026-02-09', 4), { kind: 'long', source: 'timer', stepsDone: 1, stepsTotal: 3 }, { durationSec: plannedMinutes(wk.runs[2]) * 60 - 360 });
    expect(lastWeekRuns([...sessions.slice(0, 2), nearly], plan, '2026-02-09', now, 3).completed).toBe(3);
  });

  it('matches at most one logged run to each planned run, and extra runs never raise the count', () => {
    const full = logAll(plan, 'right');
    const extra = [1, 3, 5].map((i) => sess(day('2026-02-09', i), { kind: 'free', source: 'manual', effort: 'hard' }, { durationSec: 2400 }));
    const last = lastWeekRuns([...full, ...extra], plan, '2026-02-09', now, 3);
    expect(last.completed).toBe(3);
    // The extra runs' hard efforts still count toward a week that was too much.
    expect(last.efforts.filter((e) => e === 'hard')).toHaveLength(3);
    expect(advanceKind(last)).toBe('repeat_lighter');
    // Three short runs on one day do not stand in for three planned runs.
    const same = [0, 0, 0].map(() => sess(day('2026-02-09'), { kind: 'easy', source: 'manual' }, { durationSec: 300 }));
    expect(lastWeekRuns(same, plan, '2026-02-09', now, 3).completed).toBe(0);
  });

  it('falls back to the runner’s runs a week when there is no plan for that week', () => {
    const one = [sess(day('2026-02-10'), { kind: 'easy', source: 'manual' })];
    for (const noPlan of [null, planOf('2026-02-16', wk.runs)]) {
      const last = lastWeekRuns(one, noPlan, '2026-02-09', now, 4);
      expect(last.planned).toBe(4);
      expect(last.completed).toBe(1);
      expect(advanceKind(last)).toBe('repeat');
    }
  });

  it('never moves on when the counts are not numbers', () => {
    expect(advanceKind({ planned: NaN, completed: NaN, efforts: [], longRunHard: false, weeksSinceLastRun: NaN })).toBe('repeat');
    expect(advanceKind({ planned: 3, completed: NaN, efforts: [], longRunHard: false, weeksSinceLastRun: 0 })).toBe('repeat');
  });
});

// ---------- S3 ----------

describe('S3: time off', () => {
  const profiles: [string, RunnerProfile, RunModifiers][] = [
    ['10K week 7', runner({ goal: '10k', ability: 'run_60min', step: 6, stepWeek: '2026-02-16' }), adult],
    ['half week 9, four runs', runner({ goal: 'half', ability: 'run_30min', runsPerWeek: 4, step: 8, stepWeek: '2026-02-16' }), adult],
    ['ladder week 6', runner({ goal: 'first_5k', ability: 'none', step: 5, stepWeek: '2026-02-16' }), adult],
    ['ladder, slower pace', runner({ goal: 'first_5k', ability: 'run_5min', step: 9, stepWeek: '2026-02-16' }), senior],
    ['10K week 1', runner({ goal: '10k', ability: 'run_60min', step: 0, stepWeek: '2026-02-16' }), adult],
  ];

  it('gives the same week whether the app was opened every idle week or once at the end', () => {
    for (const [name, p, mods] of profiles) {
      // The week of 16 February was run in full. Then nothing for `idle` weeks.
      const ran = good(planRunWeek(p, mods, day('2026-02-16')).runs.length);
      for (let idle = 1; idle <= 7; idle++) {
        const back = day('2026-02-16', 7 * (idle + 1));
        // Opened once, at the end of the break.
        const once = advanceRunner(p, { ...ran, weeksSinceLastRun: idle }, back, mods);
        // Opened every week, starting with the first idle week: that Monday, last week had just been run, so the program moves on.
        let weekly = advanceRunner(p, ran, day('2026-02-16', 7), mods);
        for (let i = 1; i <= idle; i++) weekly = advanceRunner(weekly, off(i), day('2026-02-16', 7 * (i + 1)), mods);
        expect([name, idle, labels(planRunWeek(weekly, mods, back))]).toEqual([name, idle, labels(planRunWeek(once, mods, back))]);
        expect([name, idle, weekly]).toEqual([name, idle, once]);
      }
    }
  });

  it('still gives the same week when the last week before the break was not run either', () => {
    for (const [name, p, mods] of profiles) {
      for (let idle = 1; idle <= 7; idle++) {
        const back = day('2026-02-16', 7 * (idle + 1));
        const once = advanceRunner(p, off(idle), back, mods);
        let weekly = p;
        for (let i = 1; i <= idle; i++) weekly = advanceRunner(weekly, off(i), day('2026-02-16', 7 * (i + 1)), mods);
        expect([name, idle, labels(planRunWeek(weekly, mods, back))]).toEqual([name, idle, labels(planRunWeek(once, mods, back))]);
        expect([name, idle, weekly.step]).toEqual([name, idle, once.step]);
      }
    }
  });

  it('comes back with no tempo or interval run after 2 or 3 weeks off', () => {
    for (let step = 4; step <= 9; step++) {
      for (const idle of [2, 3]) {
        const p = runner({ goal: '10k', ability: 'run_60min', step, stepWeek: '2026-02-16' });
        const back = day('2026-02-16', 7 * (idle + 1));
        const wk = planRunWeek(advanceRunner(p, off(idle), back, adult), adult, back);
        expect([step, idle, wk.runs.filter((r) => isQualityRun(r.kind)).length]).toEqual([step, idle, 0]);
      }
    }
  });

  it('comes back at no more than about 60% of the last week run after 4 or more weeks off', () => {
    for (const [name, p, mods] of profiles) {
      const before = weekRunningMinutes(planRunWeek(p, mods, day('2026-02-16')).runs);
      const back = day('2026-02-16', 7 * 6);
      const wk = planRunWeek(advanceRunner(p, off(5), back, mods), mods, back);
      expect(wk.runs.some((r) => isQualityRun(r.kind))).toBe(false);
      expect([name, weekRunningMinutes(wk.runs) <= Math.ceil(before * 0.6)]).toEqual([name, true]);
    }
  });

  it('drops onto the run/walk ladder when even the plan’s first week is too much', () => {
    const p = runner({ goal: '10k', ability: 'run_60min', step: 0, stepWeek: '2026-02-16' });
    const back = day('2026-02-16', 7 * 6);
    const next = advanceRunner(p, off(5), back, adult);
    const wk = planRunWeek(next, adult, back);
    expect(wk.phase).toBe('run_walk');
    // And it still leads back into the 10K plan.
    let q = next;
    let phase = wk.phase as string;
    for (let w = 1; w < 30 && phase === 'run_walk'; w++) {
      q = advanceRunner(q, good(3), day('2026-02-16', 7 * (6 + w)), adult);
      phase = planRunWeek(q, adult, day('2026-02-16', 7 * (6 + w))).phase;
    }
    expect(phase).toBe('base');
  });
});

// ---------- S4 ----------

describe('S4: race day for someone still on run/walk', () => {
  it('keeps the walk breaks and never asks for a long run without stopping', () => {
    // Race in week 4, age 60, cannot run yet.
    let p = runner({ goal: 'half', ability: 'none', raceDate: iso(day(START, 7 * 3 + 5)) });
    let built = 0;
    for (let w = 0; w < 4; w++) {
      const wk = planRunWeek(p, senior, day(START, 7 * w));
      expect(wk.raceUnready).toBe(true);
      const race = wk.runs.find((r) => r.kind === 'race');
      if (w < 3) {
        expect(race).toBeUndefined();
        built = Math.max(built, ...wk.runs.map(longest));
      } else {
        expect(race).toBeDefined();
        expect(longest(race!)).toBeLessThanOrEqual(2 * built);
        expect(race!.blocks.some((b) => b.steps.some((s) => s.kind === 'walk'))).toBe(true);
        expect(cleanPlanRun(race)).not.toBeNull();
      }
      p = advanceRunner(p, good(3), day(START, 7 * (w + 1)), senior);
    }
  });

  it('does not count a rung that was skipped on the way into race week as built', () => {
    // 12 minute runs, then 15, then two all-easy weeks skip the 20 minute rung: race week is on 25 minute runs.
    const p = runner({ goal: 'first_5k', ability: 'run_15min', step: 3, stepWeek: '2026-01-19', skippedOn: '2026-01-19', raceDate: '2026-01-24' });
    const wk = planRunWeek(p, adult, day('2026-01-19'));
    const race = wk.runs.find((r) => r.kind === 'race')!;
    // The longest run without stopping so far is 15 minutes, so race day is not 40 minutes without stopping.
    expect(longest(race)).toBeLessThanOrEqual(30);
    expect(wk.raceUnready).toBe(true);
    // Without the skip the 20 minute rung was run last week, and 40 minutes is within reach.
    const steady = planRunWeek({ ...p, skippedOn: undefined }, adult, day('2026-01-19'));
    expect(longest(steady.runs.find((r) => r.kind === 'race')!)).toBe(40);
    expect(steady.raceUnready).toBe(false);
  });

  it('does not flag a race the full program prepares for', () => {
    for (const goal of ['5k', '10k', 'half'] as const) {
      // The half needs its 24 weeks; 20 are plenty for the shorter races.
      const p = runner({ goal, ability: 'run_30min', raceDate: iso(day(START, 7 * (goal === 'half' ? 24 : 20) + 5)) });
      expect([goal, planRunWeek(p, adult, day(START)).raceUnready]).toEqual([goal, false]);
    }
  });
});

// ---------- S5 ----------

describe('S5: race week with no race date', () => {
  it('moves on after race week however few runs were done', () => {
    const p = runner({ goal: '10k', ability: 'run_30min', step: 9 });
    expect(planRunWeek(p, adult, day(START)).raceWeek).toBe(true);
    for (const last of [good(3, { completed: 1 }), good(3, { completed: 0, weeksSinceLastRun: 1 }), good(3, { efforts: ['hard', 'hard'], longRunHard: true })]) {
      const next = advanceRunner(p, last, day(START, 7), adult);
      const wk = planRunWeek(next, adult, day(START, 7));
      expect(wk.raceWeek).toBe(false);
      expect(wk.runs.some((r) => r.kind === 'race')).toBe(false);
      expect(wk.phase).toBe('maintain');
    }
  });
});

describe('after the program', () => {
  it('forgets where an earlier program ended once a new race date puts the runner back in training', () => {
    // Finished the 10K plan (steady at step 8), then set a race 20 weeks off and trained on.
    const p = runner({ goal: '10k', ability: 'run_30min', step: 8, peakStep: 8, raceDate: iso(day(START, 7 * 20 + 5)) });
    const next = advanceRunner(p, good(3), day(START, 7), adult);
    expect(next.step).toBe(9);
    expect(next.peakStep).toBeUndefined();
    // When that race is behind them, the level they reached this time is the one that is kept.
    const raced = advanceRunner({ ...next, step: 15, stepWeek: iso(day(START, 7 * 20)) }, good(3), day(START, 7 * 21), adult);
    expect([raced.step, raced.peakStep]).toEqual([15, 15]);
  });
});

// ---------- S6 ----------

describe('S6: placing runs', () => {
  const p = runner({ goal: '10k', ability: 'run_60min', runsPerWeek: 4, step: 5 });
  const wk4 = planRunWeek(p, adult, day(START)).runs;
  const leg = (dayOfWeek: number) => ({ dayOfWeek, exercises: [{ name: 'Goblet squat' }] });
  const upper = (dayOfWeek: number) => ({ dayOfWeek, exercises: [{ name: 'Bench press' }] });

  it('says so when the long run could not go on the day picked because that day is blacked out', () => {
    const r = placeRuns([leg(0), upper(2), leg(4)], wk4, [6], 6);
    expect(r.placed.find((x) => x.run.kind === 'long')!.dayOfWeek).not.toBe(6);
    expect(r.compromises).toContain('long_run_day');
  });

  it('makes the tempo run an easy run rather than leave two hard days back to back', () => {
    expect(wk4.some((r) => isQualityRun(r.kind))).toBe(true);
    const r = placeRuns([], wk4, [0, 1, 2, 3, 4], 6);
    const hard = r.placed.filter((x) => isHardRun(x.run.kind));
    expect(hard.map((x) => x.run.kind)).toEqual(['long']);
    expect(r.compromises).toContain('quality_made_easy');
    expect(r.compromises).not.toContain('hard_runs_close');
    // Same length, just easy.
    const tempo = wk4.find((x) => isQualityRun(x.kind))!;
    const easy = r.placed.find((x) => x.run.kind === 'easy')!;
    expect(plannedMinutes(easy.run)).toBe(plannedMinutes(tempo));
  });
});

// ---------- S9 ----------

describe('S9: who gets tempo and interval sessions', () => {
  function kinds(goal: RunGoal, mods: RunModifiers): Set<string> {
    const seen = new Set<string>();
    // A far-off race so the plan runs long enough to reach every session it would ever use.
    let p = runner({ goal, ability: 'run_30min', raceDate: iso(day(START, 7 * 40 + 5)) });
    for (let w = 0; w < 40; w++) {
      for (const r of planRunWeek(p, mods, day(START, 7 * w)).runs) seen.add(r.kind);
      p = advanceRunner(p, good(3), day(START, 7 * (w + 1)), mods);
    }
    return seen;
  }

  it('gives runners under 16 easy and long runs only', () => {
    for (const goal of ['5k', '10k', 'half'] as const) {
      const seen = kinds(goal, teen);
      expect([goal, seen.has('tempo'), seen.has('intervals')]).toEqual([goal, false, false]);
    }
  });

  it('gives runners of 55 and up, and runners with sore knees, tempo but no hard repeats', () => {
    for (const mods of [senior, knees]) {
      for (const goal of ['5k', '10k'] as const) {
        const seen = kinds(goal, mods);
        expect([goal, seen.has('tempo'), seen.has('intervals')]).toEqual([goal, true, false]);
      }
    }
    expect(kinds('10k', adult).has('intervals')).toBe(true);
  });
});

// ---------- Other fixes ----------

describe('cutback and lighter weeks', () => {
  function liveWeeks(p0: RunnerProfile, mods: RunModifiers, n: number, last: (w: number, wk: RunWeek) => LastWeekRuns = (_, wk) => good(wk.runs.length)) {
    const out: (RunWeek & { mins: number })[] = [];
    let p = p0;
    for (let w = 0; w < n; w++) {
      const wk = planRunWeek(p, mods, day(START, 7 * w));
      out.push({ ...wk, mins: weekRunningMinutes(wk.runs) });
      p = advanceRunner(p, last(w, wk), day(START, 7 * (w + 1)), mods);
    }
    return out;
  }

  it('comes back from a cutback week to the week before it, not above', () => {
    for (const goal of ['5k', '10k', 'half'] as const) {
      for (const runsPerWeek of [3, 4] as const) {
        const weeks = liveWeeks(runner({ goal, ability: 'run_30min', runsPerWeek, raceDate: iso(day(START, 7 * 30 + 5)) }), adult, 24);
        weeks.forEach((wk, i) => {
          if (i < 2 || !weeks[i - 1].cutback) return;
          expect([goal, runsPerWeek, i, wk.mins <= weeks[i - 2].mins]).toEqual([goal, runsPerWeek, i, true]);
        });
      }
    }
  });

  it('comes back from a lighter week to the same week in full before moving on', () => {
    const hard = (w: number, wk: RunWeek) => (w === 5 ? good(wk.runs.length, { efforts: ['hard', 'hard'] }) : good(wk.runs.length));
    const weeks = liveWeeks(runner({ goal: 'half', ability: 'run_60min' }), adult, 9, hard);
    expect(weeks[6].lighter).toBe(true);
    expect(weeks[7].lighter).toBe(false);
    expect(weeks[7].mins).toBe(weeks[5].mins);
    expect(weeks[8].mins).toBeGreaterThanOrEqual(weeks[7].mins);
  });

  it('takes the lower single reduction when a lighter week lands on a cutback week', () => {
    const p = runner({ goal: 'half', ability: 'run_60min', step: 3 });
    const cut = planRunWeek(p, adult, day(START));
    expect(cut.cutback).toBe(true);
    const both = planRunWeek({ ...p, lighter: true }, adult, day(START));
    expect(weekRunningMinutes(both.runs)).toBe(weekRunningMinutes(cut.runs));
  });

  it('takes 10 to 25% off a lighter run/walk week, never half', () => {
    for (let step = 0; step < 12; step++) {
      const p = runner({ goal: 'first_5k', ability: 'none', step });
      const full = weekRunningMinutes(planRunWeek(p, adult, day(START)).runs);
      const light = weekRunningMinutes(planRunWeek({ ...p, lighter: true }, adult, day(START)).runs);
      const cut = 1 - light / full;
      expect([step, cut >= 0.08 && cut <= 0.26]).toEqual([step, true]);
    }
  });
});

describe('5K plan', () => {
  it('never brings in hard repeats for the first time in the week before the race', () => {
    for (const runsPerWeek of [3, 4] as const) {
      for (const raceIn of [null, 5, 6, 7, 8, 9, 10, 12]) {
        let p = runner({ goal: '5k', ability: 'run_30min', runsPerWeek, raceDate: raceIn === null ? null : iso(day(START, 7 * (raceIn - 1) + 5)) });
        let seenIntervals = false;
        for (let w = 0; w < 14; w++) {
          const wk = planRunWeek(p, adult, day(START, 7 * w));
          const has = wk.runs.some((r) => r.kind === 'intervals');
          if (has && !seenIntervals) expect([runsPerWeek, raceIn, w, (wk.weeksToRace ?? 99) >= 2]).toEqual([runsPerWeek, raceIn, w, true]);
          seenIntervals = seenIntervals || has;
          p = advanceRunner(p, good(wk.runs.length), day(START, 7 * (w + 1)), adult);
        }
      }
    }
  });
});

// ---------- Whole programs, lived every way ----------

type Pattern = 'perfect' | 'alleasy' | 'onemissed' | 'allhard' | 'off3once' | 'off5once' | 'off3weekly' | 'off5weekly';
const PATTERNS: Pattern[] = ['perfect', 'alleasy', 'onemissed', 'allhard', 'off3once', 'off5once', 'off3weekly', 'off5weekly'];
const CAPS: Record<string, number> = { '5k': 45, '10k': 75, half: 120 };

/** Live one program and return every rule it broke. */
function broken(goal: RunGoal, ability: RunAbility, runsPerWeek: 3 | 4, mods: RunModifiers, pattern: Pattern, longRunDay: number, raceIn: number | null, raceDow: number): string[] {
  const out: string[] = [];
  const raceDate = raceIn === null ? null : iso(day(START, 7 * raceIn + raceDow));
  let p = runner({ goal, ability, runsPerWeek, longRunDay, raceDate });
  const id = `${goal}/${ability}/${runsPerWeek}/${pattern}/lrd${longRunDay}/race${raceIn}+${raceDow}`;
  const V = (what: string, w: number) => out.push(`${id} week ${w}: ${what}`);
  let today = day(START);
  let prevHard: number | null = null;
  let best = 0;
  let bestLong = 0;
  let builtCont = 0;
  let easyStreak = 0;
  let raceWeeks = 0;
  let wasLadder = true;
  let racedOn: Date | null = null;
  const weeks = Math.max(30, (raceIn ?? 0) + 6);
  for (let w = 0; w < weeks; w++) {
    const wk = planRunWeek(p, mods, today);
    const runs = wk.runs;
    const monday = day(mondayOf(today));
    for (const r of runs) if (!cleanPlanRun(r)) V(`run would be dropped by cleanPlanRun (${r.kind})`, w);
    const quality = runs.filter((r) => isQualityRun(r.kind));
    if (quality.length > 1) V('two quality sessions', w);
    if (quality.length && wk.phase === 'run_walk') V('quality on run/walk', w);
    if (wk.raceWeek !== runs.some((r) => r.kind === 'race')) V('race week and race run disagree', w);
    if (wk.raceWeek) raceWeeks++;

    const nonRace = runs.filter((r) => r.kind !== 'race');
    const mins = weekRunningMinutes(nonRace);
    const long = Math.max(0, ...runs.filter((r) => r.kind === 'long').map(runningMinutes));
    // The run/walk program is the ladder all the way, the weeks after a race included: its last rungs are runs without a walk break.
    const ladder = wk.phase === 'run_walk' || runs.some((r) => r.kind === 'run_walk') || goal === 'first_5k';
    if (!ladder && !wasLadder) {
      if (mins > Math.floor(best * 1.1) + 1) V(`week of ${mins} min is over 10% above the best so far (${best})`, w);
      if (long > bestLong + 10) V(`long run ${long} is over 10 min above the longest so far (${bestLong})`, w);
    }
    if (goal !== 'first_5k' && long > CAPS[goal]) V('long run over the cap', w);

    const race = runs.find((r) => r.kind === 'race');
    if (race && longest(race) > 2 * Math.max(builtCont, 1)) V(`race asks for ${longest(race)} min without stopping, longest built is ${builtCont}`, w);

    const placement = placeRuns([], runs, [], longRunDay, { raceDay: wk.raceWeek ? raceDayOf(p) : null, prevHardDay: prevHard, ...wk.limits });
    if (placement.unplaced.length) V('a run was not placed', w);
    const hard = placement.placed.filter((x) => isHardRun(x.run.kind)).map((x) => x.dayOfWeek);
    for (let i = 1; i < hard.length; i++) if (hard[i] - hard[i - 1] < 2) V('hard runs back to back', w);
    if (prevHard === 6 && hard.includes(0)) V('hard Sunday then hard Monday', w);
    for (const x of placement.placed) {
      const at = new Date(monday);
      at.setDate(at.getDate() + x.dayOfWeek);
      if (raceDate) {
        const gapDays = Math.round((day(raceDate).getTime() - at.getTime()) / 86400000);
        if (x.run.kind === 'long' && gapDays >= 0 && gapDays <= 3) V(`long run ${gapDays} days before the race`, w);
        if (isQualityRun(x.run.kind) && gapDays >= 0 && gapDays < 5) V(`quality run ${gapDays} days before the race`, w);
        if (x.run.kind === 'race' && gapDays !== 0) V('race not on race day', w);
      }
      if (x.run.kind === 'race') racedOn = at;
      else if (racedOn && isHardRun(x.run.kind) && Math.round((at.getTime() - (racedOn as Date).getTime()) / 86400000) <= 3) V('hard run within 3 days after the race', w);
    }
    prevHard = lastHard(placement.placed);
    best = Math.max(best, mins);
    bestLong = Math.max(bestLong, long, ...nonRace.map(longest));
    builtCont = Math.max(builtCont, ...nonRace.map(longest));
    wasLadder = ladder;

    // How the week went.
    const n = runs.length;
    let last = good(n, { efforts: runs.map(() => 'right' as Effort) });
    if (pattern === 'alleasy') last = good(n, { efforts: runs.map(() => 'easy' as Effort), easyWeeks: ++easyStreak });
    if (pattern === 'onemissed') last = good(n, { completed: n - 1, efforts: runs.slice(1).map(() => 'right' as Effort) });
    if (pattern === 'allhard' && w % 3 === 1) last = good(n, { efforts: runs.map(() => 'hard' as Effort), longRunHard: true });
    const m = /^off(\d)(once|weekly)$/.exec(pattern);
    if (m && w === 6) {
      const k = Number(m[1]);
      for (let j = 1; j <= k; j++) {
        today = day(iso(today), 7);
        if (m[2] === 'weekly') p = advanceRunner(p, { planned: n, completed: 0, efforts: [], longRunHard: false, weeksSinceLastRun: j }, today, mods);
      }
      today = day(iso(today), 7);
      p = advanceRunner(p, { planned: n, completed: 0, efforts: [], longRunHard: false, weeksSinceLastRun: m[2] === 'weekly' ? k + 1 : k }, today, mods);
      prevHard = null;
      continue;
    }
    today = day(iso(today), 7);
    const next = advanceRunner(p, last, today, mods);
    if (advanceRunner(next, last, today, mods) !== next) V('advancing twice in one week changed the profile', w);
    p = next;
  }
  if (raceDate === null && raceWeeks > 1) out.push(`${id}: race week came ${raceWeeks} times`);
  return out;
}

describe('whole programs, lived every way', () => {
  it('keep every safety rule with skipping, lighter weeks, missed runs and time off', () => {
    const bad: string[] = [];
    for (const goal of ['first_5k', '5k', '10k', 'half'] as const) {
      for (const ability of ['none', 'run_15min', 'run_30min', 'run_60min'] as const) {
        for (const pattern of PATTERNS) {
          for (const [mods, runsPerWeek, longRunDay] of [[adult, 3, 6], [senior, 4, 0], [teen, 3, 5]] as const) {
            bad.push(...broken(goal, ability, runsPerWeek, mods, pattern, longRunDay, null, 0));
          }
        }
      }
    }
    expect(bad.slice(0, 12)).toEqual([]);
  });

  it('keep every safety rule with race day on every weekday, near and far', () => {
    const bad: string[] = [];
    for (const goal of ['first_5k', '5k', '10k', 'half'] as const) {
      for (const ability of ['none', 'run_30min', 'run_60min'] as const) {
        for (const raceIn of [2, 4, 9, 13, 20]) {
          for (let raceDow = 0; raceDow < 7; raceDow++) {
            for (const [mods, runsPerWeek, longRunDay, pattern] of [[adult, 3, 6, 'perfect'], [adult, 4, 0, 'onemissed'], [senior, 3, 5, 'allhard'], [adult, 3, 2, 'off3once']] as const) {
              bad.push(...broken(goal, ability, runsPerWeek, mods, pattern, longRunDay, raceIn, raceDow));
            }
          }
        }
      }
    }
    expect(bad.slice(0, 12)).toEqual([]);
  });
});
