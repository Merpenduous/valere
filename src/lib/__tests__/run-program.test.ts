import { describe, expect, it } from '@jest/globals';

import { buildRulePlan } from '../plan';
import {
  advanceKind,
  advanceRunner,
  buildRunWeek,
  entryStage,
  goalAvailable,
  isHardRun,
  isQualityRun,
  isSlowPaced,
  longestRunBeforeRace,
  placeRuns,
  plannedMinutes,
  planRunWeek,
  programWeeks,
  raceDayOf,
  RUN_WALK_STAGES,
  runLabel,
  runningMinutes,
  weekRunningMinutes,
} from '../run-program';
import type { LastWeekRuns, RunModifiers, RunPlacement, RunWeek } from '../run-program';
import type { OnboardingAnswers, PlanRun, RunAbility, RunGoal, RunnerProfile } from '../types';

const START = '2026-01-05'; // a Monday

/** Noon on `iso` plus some days, so week maths never sits on a midnight edge. */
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

function runner(over: Partial<RunnerProfile> = {}): RunnerProfile {
  return { goal: '5k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', startedOn: START, step: 0, stepWeek: START, ...over };
}

/** A week where every run was done and felt fine. */
function good(planned: number, over: Partial<LastWeekRuns> = {}): LastWeekRuns {
  return { planned, completed: planned, efforts: [], longRunHard: false, weeksSinceLastRun: 0, ...over };
}

type Lived = RunWeek & { step: number; placement: RunPlacement };

/** Live the program week by week, doing every run, until it is over (or `max` weeks). */
function live(start: RunnerProfile, mods: RunModifiers = adult, max = 60): Lived[] {
  const out: Lived[] = [];
  let p = start;
  for (let w = 0; w < max; w++) {
    const wk = planRunWeek(p, mods, day(START, 7 * w));
    if (wk.phase === 'maintain') break;
    const placement = placeRuns([], wk.runs, [], p.longRunDay ?? 5, { raceDay: wk.raceWeek ? raceDayOf(p) : null });
    out.push({ ...wk, step: p.step, placement });
    p = advanceRunner(p, good(wk.runs.length), day(START, 7 * (w + 1)), mods);
  }
  return out;
}

const GOALS: RunGoal[] = ['first_5k', '5k', '10k', 'half'];
const ABILITIES: RunAbility[] = ['none', 'run_5min', 'run_15min', 'run_30min', 'run_60min'];

/** Every goal, ability, runs-a-week and pace: the default plan, plus one with a far-off race so the plan runs long. */
function everyProgram(): { name: string; weeks: Lived[] }[] {
  const out: { name: string; weeks: Lived[] }[] = [];
  for (const goal of GOALS) {
    for (const ability of ABILITIES) {
      for (const runsPerWeek of [3, 4] as const) {
        for (const mods of [adult, senior]) {
          const name = `${goal} ${ability} ${runsPerWeek}/wk ${mods === senior ? 'slow' : 'normal'}`;
          out.push({ name, weeks: live(runner({ goal, ability, runsPerWeek }), mods) });
          if (goal !== 'first_5k') {
            const raceDate = iso(day(START, 7 * 44 + 5));
            out.push({ name: `${name} far race`, weeks: live(runner({ goal, ability, runsPerWeek, raceDate }), mods) });
          }
        }
      }
    }
  }
  return out;
}

const ALL = everyProgram();
const training = (w: Lived) => w.phase === 'base' || w.phase === 'build' || w.phase === 'peak';
const longOf = (w: RunWeek) => Math.max(0, ...w.runs.filter((r) => r.kind === 'long').map(runningMinutes));

describe('run/walk ladder', () => {
  it('has the twelve rungs, three sessions a week', () => {
    expect(RUN_WALK_STAGES).toHaveLength(12);
    const week = buildRunWeek(runner({ goal: 'first_5k', ability: 'none', runsPerWeek: 4 }), adult, day(START));
    expect(week.map(runLabel)).toEqual(Array(3).fill('Run 1 min, walk 2 min × 8'));
    expect(week.every((r) => r.kind === 'run_walk')).toBe(true);
  });

  it('never shortens the longest stretch of running, or adds walking, from one rung to the next', () => {
    // Total running time dips where the repeats drop (9 min x 3 is 27, then 12 min x 2 is 24), so what
    // must only ever go up is how long the runner keeps going without a walk, and the run-to-walk ratio.
    for (let i = 1; i < RUN_WALK_STAGES.length; i++) {
      const a = RUN_WALK_STAGES[i - 1];
      const b = RUN_WALK_STAGES[i];
      expect(b.runMin).toBeGreaterThan(a.runMin);
      expect(b.walkMin).toBeLessThanOrEqual(a.walkMin);
      expect(b.runMin * b.reps).toBeGreaterThanOrEqual(a.runMin * a.reps * 0.6);
    }
    expect(RUN_WALK_STAGES[11]).toEqual({ runMin: 30, walkMin: 0, reps: 1 });
  });

  it('starts on a rung that fits what the person can already do', () => {
    expect(ABILITIES.map(entryStage)).toEqual([1, 4, 8, 11, 12]);
    const first = (ability: RunAbility) => runLabel(buildRunWeek(runner({ goal: 'first_5k', ability }), adult, day(START))[0]);
    expect(first('run_5min')).toBe('Run 4 min, walk 2 min × 4');
    expect(first('run_15min')).toBe('Run 12 min, walk 2 min × 2');
    expect(first('run_30min')).toBe('Easy run 25 min');
  });

  it('climbs one rung a week to 30 minutes without stopping', () => {
    const weeks = live(runner({ goal: 'first_5k', ability: 'none' }));
    expect(weeks).toHaveLength(12);
    expect(weeks.every((w) => w.phase === 'run_walk' && w.runs.length === 3)).toBe(true);
    expect(weeks.map((w) => w.week)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(runLabel(weeks[11].runs[0])).toBe('Easy run 30 min');
    expect(weeks.flatMap((w) => w.runs).some((r) => isHardRun(r.kind))).toBe(false);
  });
});

describe('goal plans', () => {
  it('run 8, 10 and 24 weeks by default and end with race day', () => {
    for (const [goal, n] of [['5k', 8], ['10k', 10], ['half', 24]] as const) {
      const weeks = live(runner({ goal }));
      expect(weeks).toHaveLength(n);
      expect(programWeeks({ goal, ability: 'run_30min' }, adult, day(START))).toBe(n);
      expect(weeks[0].runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'long']);
      expect(weeks[n - 1].runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'race']);
      expect(weeks[n - 1].raceWeek).toBe(true);
      expect(weeks.every((w, i) => w.week === i + 1 && w.of === n)).toBe(true);
    }
  });

  it('orders the week easy, quality or easy, long, and a fourth easy run', () => {
    const weeks = live(runner({ goal: '10k', runsPerWeek: 4 }));
    expect(weeks[0].runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'long', 'easy']);
    // Week 5 only comes back from the cutback, so the first tempo run is in week 6.
    expect(weeks[4].runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'long', 'easy']);
    expect(weeks[5].runs.map((r) => r.kind)).toEqual(['easy', 'tempo', 'long', 'easy']);
    expect(weeks[6].runs.map((r) => r.kind)).toEqual(['easy', 'tempo', 'long', 'easy']);
    // With race day well off, hard repeats come in after the tempo run.
    const far = live(runner({ goal: '10k', runsPerWeek: 4, raceDate: iso(day(START, 7 * 19 + 5)) }));
    expect(far[9].runs.map((r) => r.kind)).toEqual(['easy', 'intervals', 'long', 'easy']);
  });

  it('moves from base to build to peak to taper', () => {
    expect(live(runner({ goal: '5k' })).map((w) => w.phase)).toEqual(['base', 'base', 'base', 'base', 'base', 'build', 'peak', 'taper']);
    const half = live(runner({ goal: 'half' })).map((w) => w.phase);
    expect(half.slice(0, 9).every((p) => p === 'base')).toBe(true);
    expect(half.slice(9, 21).every((p) => p === 'build')).toBe(true);
    expect(half.slice(21)).toEqual(['peak', 'taper', 'taper']);
  });

  it('starts tempo at 10 minutes and uses hard repeats with equal recoveries for 5K and 10K only', () => {
    for (const { name, weeks } of ALL) {
      const quality = weeks.flatMap((w) => w.runs).filter((r) => isQualityRun(r.kind));
      const tempos = quality.filter((r) => r.kind === 'tempo').map((r) => r.blocks.flatMap((b) => b.steps).find((s) => s.kind === 'tempo')!.seconds / 60);
      if (tempos.length) expect(tempos[0]).toBe(10);
      for (const t of tempos) expect([10, 15, 20]).toContain(t);
      for (const r of quality.filter((q) => q.kind === 'intervals')) {
        expect(name.startsWith('half')).toBe(false);
        const set = r.blocks.find((b) => b.steps.length === 2)!;
        expect(set.reps).toBeGreaterThanOrEqual(4);
        expect(set.reps).toBeLessThanOrEqual(6);
        expect(set.steps.map((s) => s.kind)).toEqual(['hard', 'recover']);
        expect([120, 180]).toContain(set.steps[0].seconds);
        expect(set.steps[1].seconds).toBe(set.steps[0].seconds);
      }
    }
    const far = ALL.find((p) => p.name === '10k run_30min 3/wk normal far race')!.weeks;
    const labels = far.flatMap((w) => w.runs).map(runLabel);
    expect(labels.some((l) => /^Tempo run \d+ min, 20 min steady$/.test(l))).toBe(true);
    expect(labels).toContain('Intervals 46 min: 6 × 3 min hard, 3 min easy');
  });

  it('keeps the long run under the cap for the distance', () => {
    for (const [goal, cap] of [['5k', 45], ['10k', 75], ['half', 120]] as const) {
      const far = ALL.filter((p) => p.name.startsWith(`${goal} `) && p.name.endsWith('far race'));
      expect(far.length).toBeGreaterThan(0);
      for (const { weeks } of far) expect(Math.max(...weeks.map(longOf))).toBeLessThanOrEqual(cap);
      // A fit runner with plenty of time gets all the way there.
      const fit = far.find((p) => p.name === `${goal} run_60min 3/wk normal far race`)!.weeks;
      expect(Math.max(...fit.map(longOf))).toBe(cap);
    }
  });
});

describe('progression limits, across every program', () => {
  it('raises weekly running time by no more than about 10%', () => {
    for (const { name, weeks } of ALL) {
      let peak = 0;
      for (const w of weeks) {
        const min = weekRunningMinutes(w.runs);
        if (training(w) && !w.cutback && peak > 0) {
          if (min > peak * 1.1 + 0.5) throw new Error(`${name} week ${w.week}: ${min} min after a best of ${peak}`);
        }
        // Taper weeks and race day are never the base for a later increase.
        if (training(w)) peak = Math.max(peak, min);
        else if (w.phase === 'run_walk') peak = min;
      }
    }
  });

  it('raises the long run by no more than 10 minutes a week', () => {
    for (const { name, weeks } of ALL) {
      let best = 0;
      for (const w of weeks.filter(training)) {
        const long = longOf(w);
        if (best > 0 && long > best + 10) throw new Error(`${name} week ${w.week}: long run ${long} after ${best}`);
        best = Math.max(best, long);
      }
    }
  });

  it('makes every fourth week a cutback at about 80%, with easy running only', () => {
    for (const { name, weeks } of ALL) {
      let loading = 0;
      let before = 0;
      for (const w of weeks.filter(training)) {
        const min = weekRunningMinutes(w.runs);
        if (!w.cutback) {
          loading++;
          before = min;
          if (loading > 3) throw new Error(`${name} week ${w.week}: four building weeks in a row`);
          continue;
        }
        loading = 0;
        expect(w.runs.some((r) => isQualityRun(r.kind))).toBe(false);
        expect(min / before).toBeGreaterThan(0.7);
        expect(min / before).toBeLessThan(0.86);
      }
    }
    expect(live(runner({ goal: '10k' })).map((w) => w.cutback)).toEqual([false, false, false, true, false, false, false, true, false, false]);
  });

  it('changes one thing at a time: a new quality session never comes with more time', () => {
    for (const { weeks } of ALL) {
      let prev: Lived | null = null;
      for (const w of weeks.filter((x) => training(x) && !x.cutback)) {
        const q = w.runs.find((r) => isQualityRun(r.kind));
        const before = prev?.runs.find((r) => isQualityRun(r.kind));
        if (prev && q && (!before || runLabel(before).replace(/\d+ min/, '') !== runLabel(q).replace(/\d+ min/, ''))) {
          expect(longOf(w)).toBe(longOf(prev));
          expect(runningMinutes(w.runs[0])).toBe(runningMinutes(prev.runs[0]));
        }
        prev = w;
      }
    }
  });

  it('has at most one quality session a week, and none on run/walk or in the first 5K program', () => {
    for (const { name, weeks } of ALL) {
      for (const w of weeks) {
        const quality = w.runs.filter((r) => isQualityRun(r.kind)).length;
        expect(quality).toBeLessThanOrEqual(1);
        if (w.phase === 'run_walk' || name.startsWith('first_5k')) expect(quality).toBe(0);
      }
    }
  });

  it('never puts two hard runs on back-to-back days', () => {
    for (const { name, weeks } of ALL) {
      for (const w of weeks) {
        expect(w.placement.unplaced).toEqual([]);
        expect(w.placement.placed).toHaveLength(w.runs.length);
        const hard = w.placement.placed.filter((p) => isHardRun(p.run.kind)).map((p) => p.dayOfWeek);
        for (const a of hard) {
          for (const b of hard) {
            if (a !== b && (Math.abs(a - b) === 1 || Math.abs(a - b) === 6)) throw new Error(`${name} week ${w.week}: hard runs on days ${a} and ${b}`);
          }
        }
        expect(w.placement.compromises).not.toContain('hard_runs_close');
      }
    }
  });

  it('starts and ends every run with a 5 minute walk', () => {
    for (const { weeks } of ALL) {
      for (const run of weeks.flatMap((w) => w.runs)) {
        expect(run.blocks[0]).toEqual({ reps: 1, steps: [{ kind: 'warmup', seconds: 300 }] });
        expect(run.blocks[run.blocks.length - 1]).toEqual({ reps: 1, steps: [{ kind: 'cooldown', seconds: 300 }] });
        expect(plannedMinutes(run)).toBeGreaterThanOrEqual(runningMinutes(run) + 10);
        expect(run.blocks.every((b) => b.reps >= 1 && b.steps.every((s) => s.seconds > 0))).toBe(true);
      }
    }
  });
});

describe('gates', () => {
  it('puts the run/walk ladder in front of a 10K for someone who cannot run 30 minutes yet', () => {
    const weeks = live(runner({ goal: '10k', ability: 'run_5min' }));
    expect(weeks).toHaveLength(9 + 10);
    expect(weeks.slice(0, 9).every((w) => w.phase === 'run_walk')).toBe(true);
    expect(runLabel(weeks[0].runs[0])).toBe('Run 4 min, walk 2 min × 4');
    expect(runLabel(weeks[8].runs[0])).toBe('Easy run 30 min');
    expect(weeks[9].phase).toBe('base');
    expect(weeks[9].runs.map(runLabel)).toEqual(['Easy run 25 min', 'Easy run 25 min', 'Long run 30 min']);
    expect(weeks[18].runs[2].kind).toBe('race');
    // Someone who can run 30 minutes goes straight to the plan.
    expect(live(runner({ goal: '10k', ability: 'run_30min' }))[0].phase).toBe('base');
  });

  it('only offers the half marathon to someone who can run 30 minutes', () => {
    expect(ABILITIES.map((a) => goalAvailable('half', a))).toEqual([false, false, false, true, true]);
    for (const goal of ['first_5k', '5k', '10k'] as const) expect(ABILITIES.every((a) => goalAvailable(goal, a))).toBe(true);
    // A profile that slipped through is still safe: it starts on run/walk, not on long runs.
    const weeks = live(runner({ goal: 'half', ability: 'run_15min' }));
    expect(weeks[0].phase).toBe('run_walk');
    expect(weeks).toHaveLength(5 + 24);
    expect(live(runner({ goal: 'half', ability: 'run_30min' }))[0].phase).toBe('base');
  });
});

describe('race dates and the taper', () => {
  const raceIn = (weeks: number, dow = 5) => iso(day(START, 7 * (weeks - 1) + dow));

  it('tapers a 5K and a 10K for one week at about 70%', () => {
    for (const goal of ['5k', '10k'] as const) {
      const weeks = live(runner({ goal }));
      const peak = weeks[weeks.length - 2];
      const race = weeks[weeks.length - 1];
      expect(peak.phase).toBe('peak');
      expect(race.phase).toBe('taper');
      expect(runningMinutes(race.runs[0]) / runningMinutes(peak.runs[0])).toBeCloseTo(0.7, 1);
      expect(race.runs.some((r) => isQualityRun(r.kind) || r.kind === 'long')).toBe(false);
      expect(runLabel(race.runs[2])).toBe(goal === '5k' ? 'Race day: 5K' : 'Race day: 10K');
      expect(race.runs[2].distanceMi).toBe(goal === '5k' ? 3.1 : 6.2);
    }
  });

  it('tapers a half for two weeks, about 75% then 50%', () => {
    const weeks = live(runner({ goal: 'half', ability: 'run_60min' }));
    expect(weeks).toHaveLength(18);
    // Week 15 is the last full week: the last building week after it is a lighter one, then the taper.
    const [full, peak, first, race] = weeks.slice(14);
    expect([full.phase, peak.phase, first.phase, race.phase]).toEqual(['build', 'peak', 'taper', 'taper']);
    expect(peak.cutback).toBe(true);
    expect(longOf(first) / longOf(full)).toBeCloseTo(0.75, 1);
    expect(weekRunningMinutes(first.runs) / weekRunningMinutes(full.runs)).toBeCloseTo(0.75, 1);
    expect(runningMinutes(race.runs[0]) / runningMinutes(full.runs[0])).toBeCloseTo(0.5, 1);
    expect(race.runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'race']);
    expect(race.runs[2].distanceMi).toBe(13.1);
    expect(runLabel(race.runs[2])).toBe('Race day: Half marathon');
  });

  it('puts the race on race day and keeps quality at least 5 days before it', () => {
    for (const goal of ['5k', '10k', 'half'] as const) {
      for (let dow = 0; dow < 7; dow++) {
        const p = runner({ goal, raceDate: raceIn(goal === 'half' ? 24 : goal === '10k' ? 10 : 8, dow), longRunDay: 6 });
        expect(raceDayOf(p)).toBe(dow);
        const weeks = live(p);
        const last = weeks[weeks.length - 1];
        expect(last.raceWeek).toBe(true);
        expect(last.placement.placed.find((x) => x.run.kind === 'race')?.dayOfWeek).toBe(dow);
        // Days from each quality session to the race, wherever placement put it.
        weeks.forEach((w, i) => {
          for (const x of w.placement.placed.filter((r) => isQualityRun(r.run.kind))) {
            expect((weeks.length - 1 - i) * 7 + dow - x.dayOfWeek).toBeGreaterThanOrEqual(5);
          }
        });
        // An early-week race means the week before goes without its tempo or intervals.
        const before = weeks[weeks.length - 2].runs.some((r) => isQualityRun(r.kind));
        expect(before).toBe(dow >= 4);
      }
    }
  });

  it('stretches a half to 26 weeks when race day allows', () => {
    const weeks = live(runner({ goal: 'half', raceDate: raceIn(26) }));
    expect(weeks).toHaveLength(26);
    expect(weeks.every((w) => !w.tooClose && w.of === 26)).toBe(true);
    expect(weeks.slice(24).map((w) => w.phase)).toEqual(['taper', 'taper']);
    // The two extra weeks never rush the long run: it gets at least as far as in the 24-week plan.
    expect(Math.max(...weeks.map(longOf))).toBeGreaterThanOrEqual(Math.max(...live(runner({ goal: 'half' })).map(longOf)));
  });

  it('says so plainly when the race is too close, and builds only as far as is safe', () => {
    const p = runner({ goal: '10k', raceDate: raceIn(5) });
    const weeks = live(p);
    expect(weeks).toHaveLength(5);
    expect(weeks.every((w) => w.tooClose)).toBe(true);
    expect(weeks[0].weeksShort).toBe(5);
    expect(weeks[0].weeksToRace).toBe(4);
    expect(weeks.map((w) => w.of)).toEqual([5, 5, 5, 5, 5]);
    // The same safe weeks as the full plan, just fewer of them: nothing is rushed to hit the date.
    const full = live(runner({ goal: '10k' }));
    expect(weeks.slice(0, 3).map((w) => w.runs.map(runLabel))).toEqual(full.slice(0, 3).map((w) => w.runs.map(runLabel)));
    // The week before race week has the same easy runs, and its long run is shortened by the taper.
    expect(weeks[3].runs.slice(0, 2).map(runLabel)).toEqual(full[3].runs.slice(0, 2).map(runLabel));
    expect(longOf(weeks[3])).toBe(Math.round(longOf(full[2]) * 0.7));
    expect(longOf(weeks[3])).toBeLessThan(longOf(full[3]));
    expect(weeks.flatMap((w) => w.runs).some((r) => isQualityRun(r.kind))).toBe(false);
    expect(weeks[4].runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'race']);
    expect(longestRunBeforeRace(p, adult, day(START))).toBe(Math.max(...weeks.map(longOf)));
    expect(longestRunBeforeRace(p, adult, day(START))).toBe(42);
    expect(longestRunBeforeRace(runner({ goal: '10k' }), adult, day(START))).toBe(Math.max(...full.map(longOf)));
    expect(Math.max(...full.map(longOf))).toBeGreaterThan(42);

    const onTime = planRunWeek(runner({ goal: '10k', raceDate: raceIn(10) }), adult, day(START));
    expect([onTime.tooClose, onTime.weeksShort, onTime.weeksToRace]).toEqual([false, 0, 9]);
  });

  it('still gets a run/walk beginner to a race that comes early, with the walks kept', () => {
    const p = runner({ goal: 'first_5k', ability: 'none', raceDate: raceIn(6) });
    const weeks = live(p);
    expect(weeks).toHaveLength(6);
    expect(weeks[0].tooClose).toBe(true);
    expect(weeks[5].runs.map(runLabel)).toEqual(['Run 7 min, walk 2 min × 3', 'Run 7 min, walk 2 min × 3', 'Race day: 5K']);
    expect(longestRunBeforeRace(p, adult, day(START))).toBe(7);
  });

  it('falls back to steady easy running once the race has passed', () => {
    const p = runner({ goal: '5k', raceDate: raceIn(8), step: 8, stepWeek: iso(day(START, 56)) });
    const after = planRunWeek(p, adult, day(START, 56));
    expect(after.phase).toBe('maintain');
    expect(after.weeksToRace).toBeNull();
    expect(after.tooClose).toBe(false);
    // The week after race day is short and easy all through; the long run is back the week after that.
    expect(after.runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'easy']);
    const later = planRunWeek({ ...p, stepWeek: iso(day(START, 63)) }, adult, day(START, 63));
    expect(later.phase).toBe('maintain');
    expect(later.runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'long']);
    expect(weekRunningMinutes(after.runs)).toBeLessThan(weekRunningMinutes(later.runs));
  });
});

describe('advanceRunner', () => {
  const next = day(START, 7);
  const at = (step: number, over: Partial<RunnerProfile> = {}) => runner({ goal: '10k', ability: 'none', step, ...over });

  it('advances one step after a good week', () => {
    expect(advanceKind(good(3))).toBe('advance');
    expect(advanceKind(good(3, { efforts: ['right', 'hard', 'easy'] }))).toBe('advance');
    expect(advanceKind(good(5, { completed: 4 }))).toBe('advance');
    const p = advanceRunner(at(3), good(3), next);
    expect([p.step, p.stepWeek, p.lighter ?? false]).toEqual([4, '2026-01-12', false]);
  });

  it('advances after one missed run, and never stacks the missed run onto the next week', () => {
    expect(advanceKind(good(3, { completed: 2 }))).toBe('advance');
    expect(advanceKind(good(4, { completed: 3 }))).toBe('advance');
    const p = advanceRunner(at(3), good(3, { completed: 2 }), next);
    expect(p.step).toBe(4);
    expect(buildRunWeek(p, adult, next)).toEqual(buildRunWeek(advanceRunner(at(3), good(3), next), adult, next));
    expect(buildRunWeek(p, adult, next)).toHaveLength(3);
  });

  it('repeats the week when fewer than half the runs were done, or none were', () => {
    expect(advanceKind(good(3, { completed: 1 }))).toBe('repeat');
    expect(advanceKind(good(4, { completed: 1 }))).toBe('repeat');
    // Two of four is neither most of the week nor one missed run, so it repeats too.
    expect(advanceKind(good(4, { completed: 2 }))).toBe('repeat');
    expect(advanceKind(good(3, { completed: 0, weeksSinceLastRun: 1 }))).toBe('repeat');
    expect(advanceKind(good(3, { completed: 0 }))).toBe('repeat');
    const p = advanceRunner(at(3), good(3, { completed: 1 }), next);
    expect([p.step, p.stepWeek]).toEqual([3, '2026-01-12']);
  });

  it('steps back two weeks after 2 or 3 weeks off', () => {
    for (const weeks of [2, 3]) {
      expect(advanceKind(good(3, { completed: 0, weeksSinceLastRun: weeks }))).toBe('step_back');
      expect(advanceRunner(at(6), good(3, { completed: 0, weeksSinceLastRun: weeks }), next).step).toBe(4);
    }
    expect(advanceRunner(at(1), good(3, { completed: 0, weeksSinceLastRun: 2 }), next).step).toBe(0);
  });

  it('restarts from about half after 4 or more weeks off', () => {
    const off = good(3, { completed: 0, weeksSinceLastRun: 4 });
    expect(advanceKind(off)).toBe('restart');
    expect(advanceKind({ ...off, weeksSinceLastRun: 9 })).toBe('restart');
    const minutes = (p: RunnerProfile) => weekRunningMinutes(buildRunWeek({ ...p, raceDate: null }, adult, next));

    // On the ladder: from 15 minute runs (90 running minutes a week) back to 4 minute runs (48 a week).
    const ladder = advanceRunner(at(8, { goal: 'first_5k' }), off, next);
    expect(ladder.step).toBe(3);
    expect(minutes(ladder) / minutes(at(8, { goal: 'first_5k' }))).toBeCloseTo(0.5, 1);
    expect(ladder.off).toEqual({ from: 8, weeks: 4, minutes: 90 });

    // In a goal plan that began on the ladder: back to easy running at about half.
    const peak = at(12 + 8, { goal: '10k' });
    const back = advanceRunner(peak, off, next);
    expect(planRunWeek(back, adult, next).runs.some((r) => isHardRun(r.kind))).toBe(false);
    expect(minutes(back) / minutes(peak)).toBeGreaterThan(0.4);
    expect(minutes(back) / minutes(peak)).toBeLessThanOrEqual(0.6);

    // When even the first week of the plan is more than that, the runner comes back on run/walk
    // (here from 96 running minutes a week to 48) and works up to the plan again from there.
    const short = advanceRunner(runner({ goal: '5k', step: 5 }), off, next);
    expect([short.step, short.entryRung]).toEqual([0, 3]);
    const first = planRunWeek(short, adult, next);
    expect(first.phase).toBe('run_walk');
    expect(first.runs.map(runLabel)).toEqual(Array(3).fill('Run 4 min, walk 2 min × 4'));
    expect(weekRunningMinutes(first.runs) / minutes(runner({ goal: '5k', step: 5 }))).toBeLessThanOrEqual(0.6);
  });

  it('repeats about 10% lighter with no quality session after a hard week', () => {
    expect(advanceKind(good(3, { efforts: ['hard', 'right', 'hard'] }))).toBe('repeat_lighter');
    expect(advanceKind(good(3, { efforts: ['right'], longRunHard: true }))).toBe('repeat_lighter');
    const p = runner({ goal: '5k', step: 5 });
    const normal = planRunWeek(p, adult, day(START));
    expect(normal.runs.map((r) => r.kind)).toEqual(['easy', 'tempo', 'long']);

    const eased = advanceRunner(p, good(3, { efforts: ['hard', 'hard', 'right'] }), next);
    expect([eased.step, eased.lighter]).toEqual([5, true]);
    const week = planRunWeek(eased, adult, next);
    expect(week.lighter).toBe(true);
    expect(week.runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'long']);
    expect(weekRunningMinutes(week.runs) / weekRunningMinutes(normal.runs)).toBeCloseTo(0.9, 1);

    // The week after is the same step in full again, quality included, and only then does the program move on.
    const after = advanceRunner(eased, good(3), day(START, 14));
    expect([after.step, after.lighter ?? false]).toEqual([5, false]);
    expect(planRunWeek(after, adult, day(START, 14)).runs).toEqual(planRunWeek(p, adult, day(START, 14)).runs);
    expect(planRunWeek(after, adult, day(START, 14)).runs.some((r) => isQualityRun(r.kind))).toBe(true);
    expect(advanceRunner(after, good(3), day(START, 21)).step).toBe(6);

    // On run/walk a lighter week drops a repeat.
    const rw = advanceRunner(at(1), good(3, { efforts: ['right'], longRunHard: true }), next);
    expect(buildRunWeek(rw, adult, next).map(runLabel)).toEqual(Array(3).fill('Run 2 min, walk 2 min × 5'));
  });

  it('may skip one run/walk rung after two all-easy weeks, never more', () => {
    const easy = good(3, { efforts: ['easy', 'easy', 'easy'], easyWeeks: 2 });
    expect(advanceKind(easy)).toBe('skip_stage');
    expect(advanceKind({ ...easy, easyWeeks: 1 })).toBe('advance');
    expect(advanceKind({ ...easy, efforts: ['easy', 'easy', 'right'] })).toBe('advance');
    expect(advanceKind({ ...easy, completed: 2, efforts: ['easy', 'easy'] })).toBe('advance');
    expect(advanceRunner(at(3), easy, next).step).toBe(5);
    expect(advanceRunner(at(3), { ...easy, easyWeeks: 6 }, next).step).toBe(5);
    // Not past the top of the ladder, and never in a goal plan.
    expect(advanceRunner(at(10), easy, next).step).toBe(11);
    expect(advanceRunner(at(11), easy, next).step).toBe(12);
    expect(advanceRunner(at(14), easy, next).step).toBe(15);
    expect(advanceRunner(runner({ goal: '5k', step: 2 }), easy, next).step).toBe(3);
    // At the slower pace nobody skips: the two weeks on each rung are the point.
    expect(advanceRunner(at(3), easy, next, senior).step).toBe(4);
    // A second skip needs two all-easy weeks after the first one.
    const skipped = advanceRunner(at(3), easy, next);
    expect(skipped.skippedOn).toBe('2026-01-12');
    expect(advanceRunner(skipped, { ...easy, easyWeeks: 3 }, day(START, 14)).step).toBe(6);
    expect(advanceRunner({ ...skipped, step: 6, stepWeek: '2026-01-19' }, { ...easy, easyWeeks: 4 }, day(START, 21)).step).toBe(8);
  });

  it('only moves once a week', () => {
    const p = advanceRunner(at(3), good(3), next);
    expect(advanceRunner(p, good(3), day(START, 9))).toBe(p);
    expect(advanceRunner(p, good(3), day(START, 14)).step).toBe(5);
  });
});

describe('slower pace', () => {
  const now = day(START);

  it('applies under 16, at 55 and up, and with sore knees', () => {
    expect(isSlowPaced({ birthYear: 1990, limitations: [] }, now)).toBe(false);
    expect(isSlowPaced({ birthYear: 2011, limitations: [] }, now)).toBe(true);
    expect(isSlowPaced({ birthYear: 2010, limitations: [] }, now)).toBe(false);
    expect(isSlowPaced({ birthYear: 1971, limitations: [] }, now)).toBe(true);
    expect(isSlowPaced({ birthYear: 1972, limitations: [] }, now)).toBe(false);
    expect(isSlowPaced({ birthYear: 1990, limitations: ['knees'] }, now)).toBe(true);
    expect(isSlowPaced({ birthYear: 1990, limitations: ['back', 'shoulders'] }, now)).toBe(false);
    expect(isSlowPaced({ limitations: [] }, now)).toBe(false);
    expect(isSlowPaced(null, now)).toBe(false);
  });

  it('spends two weeks on each run/walk rung', () => {
    const answers: OnboardingAnswers = { goals: ['health'], experience: 'new', daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: ['knees'] };
    const weeks = live(runner({ goal: 'first_5k', ability: 'none' }), answers);
    expect(weeks).toHaveLength(24);
    weeks.forEach((w, i) => expect(runLabel(w.runs[0])).toBe(runLabel(live(runner({ goal: 'first_5k', ability: 'none' }))[Math.floor(i / 2)].runs[0])));
  });

  it('repeats each building week of a goal plan, so the same plan takes longer', () => {
    const normal = live(runner({ goal: '5k' }));
    const slow = live(runner({ goal: '5k' }), senior);
    expect(slow).toHaveLength(15);
    expect(programWeeks({ goal: '5k', ability: 'run_30min' }, senior, now)).toBe(15);
    expect(slow[1].runs.map(runLabel)).toEqual(slow[0].runs.map(runLabel));
    expect(Math.max(...slow.map(longOf))).toBe(Math.max(...normal.map(longOf)));
    const firstQuality = (ws: Lived[]) => ws.findIndex((w) => w.runs.some((r) => isQualityRun(r.kind)));
    // Week 5 (weeks 9 and 10 at the slower pace) only comes back from the cutback week.
    expect(firstQuality(normal)).toBe(5);
    expect(firstQuality(slow)).toBe(10);
  });
});

describe('labels and helpers', () => {
  it('counts hard and quality runs', () => {
    expect((['run_walk', 'easy', 'long', 'tempo', 'intervals', 'race'] as const).map(isHardRun)).toEqual([false, false, true, true, true, true]);
    expect((['run_walk', 'easy', 'long', 'tempo', 'intervals', 'race'] as const).map(isQualityRun)).toEqual([false, false, false, true, true, false]);
  });

  it('adds up planned and running minutes', () => {
    const [rw] = buildRunWeek(runner({ goal: 'first_5k', ability: 'none', step: 1 }), adult, day(START));
    expect(runLabel(rw)).toBe('Run 2 min, walk 2 min × 6');
    expect(runningMinutes(rw)).toBe(12);
    expect(plannedMinutes(rw)).toBe(34);
    const [easy, tempo, long] = buildRunWeek(runner({ goal: '5k', step: 5 }), adult, day(START));
    expect([easy, tempo, long].map(runLabel)).toEqual(['Easy run 27 min', 'Tempo run 27 min, 10 min steady', 'Long run 42 min']);
    expect([easy, tempo, long].map(plannedMinutes)).toEqual([37, 37, 52]);
    expect(tempo.blocks.flatMap((b) => b.steps.map((s) => `${s.kind} ${s.seconds / 60}`))).toEqual(['warmup 5', 'run 12', 'tempo 10', 'run 5', 'cooldown 5']);
    // Hard repeats only come into a plan with enough weeks before the taper: here a 10K with race day 20 weeks off.
    const intervals = buildRunWeek(runner({ goal: '10k', step: 9, stepWeek: iso(day(START, 63)), raceDate: iso(day(START, 7 * 19 + 5)) }), adult, day(START, 63))[1];
    expect(runLabel(intervals)).toBe('Intervals 28 min: 4 × 2 min hard, 2 min easy');
    expect(plannedMinutes(intervals)).toBe(38);
  });
});

describe('placeRuns', () => {
  const [easy, tempo, long] = buildRunWeek(runner({ goal: '5k', step: 5 }), adult, day(START));
  const four: PlanRun[] = [easy, tempo, long, easy];
  const upper = (dayOfWeek: number) => ({ dayOfWeek, exercises: [{ name: 'Dumbbell bench press' }, { name: 'Seated cable row' }] });
  const legs = (dayOfWeek: number) => ({ dayOfWeek, exercises: [{ name: 'Goblet squat' }, { name: 'Seated cable row' }] });
  const dayOf = (p: RunPlacement, kind: PlanRun['kind']) => p.placed.find((x) => x.run.kind === kind)!.dayOfWeek;
  const days = (p: RunPlacement) => p.placed.map((x) => x.dayOfWeek);

  it('gives every run its own day, in day order', () => {
    const p = placeRuns([], four, [], 5);
    expect(p.unplaced).toEqual([]);
    expect(p.compromises).toEqual([]);
    expect(days(p)).toEqual([...new Set(days(p))].sort((a, b) => a - b));
    expect(p.placed).toHaveLength(4);
    expect(dayOf(p, 'long')).toBe(5);
  });

  it('keeps hard runs off leg days and the day after, and lets easy runs sit next to lifting', () => {
    const p = placeRuns([legs(0), upper(2), legs(4)], [easy, tempo, long], [], 6);
    expect(p.compromises).toEqual([]);
    expect(dayOf(p, 'long')).toBe(6);
    expect([0, 1, 4, 5]).not.toContain(dayOf(p, 'tempo'));
    // With a leg day on Friday the long run moves off Saturday only if the runner did not pick it.
    const sat = placeRuns([legs(0), upper(2), legs(4)], [easy, tempo, long], []);
    expect(dayOf(sat, 'long')).toBe(6);
  });

  it('never uses a blacked-out day', () => {
    const p = placeRuns([upper(0), upper(2)], four, [1, 3, 5], 5);
    expect(p.unplaced).toEqual([]);
    for (const d of days(p)) expect([1, 3, 5]).not.toContain(d);
    // The long run cannot have its blacked-out day, and the week says so.
    expect(p.compromises).toContain('long_run_day');
  });

  it('puts the long run on the day the runner picked', () => {
    for (let d = 0; d < 7; d++) {
      const p = placeRuns([upper(0), upper(2), upper(4)], [easy, tempo, long], [], d);
      expect(dayOf(p, 'long')).toBe(d);
      expect(p.compromises).not.toContain('long_run_day');
    }
    // Weekend by default.
    expect([5, 6]).toContain(dayOf(placeRuns([], [easy, tempo, long]), 'long'));
  });

  it('keeps hard runs at least 48 hours apart, around the weekend too', () => {
    for (let d = 0; d < 7; d++) {
      const p = placeRuns([legs(1), legs(3)], four, [], d);
      const gap = Math.abs(dayOf(p, 'long') - dayOf(p, 'tempo'));
      expect(Math.min(gap, 7 - gap)).toBeGreaterThanOrEqual(2);
      expect(p.compromises).not.toContain('hard_runs_close');
    }
  });

  it('leaves at least one full rest day', () => {
    const strength = [0, 1, 2, 3, 4].map(upper);
    const p = placeRuns(strength, four, [], 5);
    expect(p.unplaced).toEqual([]);
    expect(p.compromises).not.toContain('no_rest_day');
    const busy = new Set([...strength.map((s) => s.dayOfWeek), ...days(p)]);
    expect(busy.size).toBeLessThanOrEqual(6);
  });

  it('prefers the days the runner likes to run', () => {
    expect(days(placeRuns([], [easy, tempo, long], [], 6, { runDays: [1, 3, 6] }))).toEqual([1, 3, 6]);
  });

  it('still places every run when every strength day is a leg day, and says what gave', () => {
    // The starter plan as it is today: every day is full body with a squat or hinge.
    const answers: OnboardingAnswers = { goals: ['strength'], experience: 'new', daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
    const plan = buildRulePlan(answers, day(START)).days;
    expect(plan.map((d) => d.dayOfWeek)).toEqual([0, 2, 4]);
    const p = placeRuns(plan, [easy, tempo, long], [], 5);
    expect(p.unplaced).toEqual([]);
    expect(p.placed).toHaveLength(3);
    // The long run keeps the chosen Saturday though Friday is a leg day; the app can explain that.
    expect(dayOf(p, 'long')).toBe(5);
    // The tempo run shares a lifting day rather than landing on tired legs the day after one, two days
    // or more from the long run. The easy run takes a free day beside the lifting.
    expect([...p.compromises].sort()).toEqual(['after_leg_day', 'on_leg_day']);
    expect([0, 2]).toContain(dayOf(p, 'tempo'));
    expect([1, 3, 6]).toContain(dayOf(p, 'easy'));
    expect(new Set([0, 2, 4, ...days(p)]).size).toBeLessThanOrEqual(6);

    // Five leg days and four runs: nothing clean exists, but every run still lands and the hard runs stay apart.
    const packed = placeRuns([0, 1, 2, 3, 4].map(legs), four, [], 6);
    expect(packed.unplaced).toEqual([]);
    expect(packed.placed).toHaveLength(4);
    expect(packed.compromises.length).toBeGreaterThan(0);
    expect(packed.compromises).not.toContain('hard_runs_close');
    expect(packed.compromises).not.toContain('no_rest_day');
  });

  it('hands back the runs it has no day for instead of dropping them', () => {
    const p = placeRuns([], four, [0, 1, 2, 3, 4], 5);
    expect(days(p)).toEqual([5, 6]);
    // The tempo run keeps its place but becomes an easy run, rather than sit right next to the long run.
    expect(p.placed.map((x) => x.run.kind).sort()).toEqual(['easy', 'long']);
    expect(p.placed.map((x) => plannedMinutes(x.run)).sort()).toEqual([plannedMinutes(tempo), plannedMinutes(long)].sort());
    expect(p.unplaced.map((r) => r.kind)).toEqual(['easy', 'easy']);
    expect(p.compromises).toContain('quality_made_easy');
    expect(p.compromises).not.toContain('hard_runs_close');

    const none = placeRuns([], four, [0, 1, 2, 3, 4, 5, 6]);
    expect(none.placed).toEqual([]);
    expect(none.unplaced).toHaveLength(4);
  });

  it('keeps race day on race day, even on a blacked-out day', () => {
    const week = buildRunWeek(runner({ goal: '5k', step: 7 }), adult, day(START));
    expect(week.map((r) => r.kind)).toEqual(['easy', 'easy', 'race']);
    const p = placeRuns([upper(0)], week, [6], 5, { raceDay: 6 });
    expect(dayOf(p, 'race')).toBe(6);
    expect(p.unplaced).toEqual([]);
    // With no race date the race takes the long-run day.
    expect(dayOf(placeRuns([], week, [], 5), 'race')).toBe(5);
  });
});
