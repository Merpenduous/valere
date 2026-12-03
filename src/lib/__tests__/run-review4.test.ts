// A week held to what was really run (`heldToRecent`) must not cut the long
// run to make room for a tempo. Found by the third review: a runner who skips
// one easy run every week was given [easy 22, tempo 28, long 30] the week
// after long runs of 35 to 37 minutes.
import { describe, expect, it } from '@jest/globals';

import { advanceRunner, heldToRecent, type LastWeekRuns, longMinutes, planRunWeek, runningMinutes, trainingMinutes } from '../run-program';
import type { PlanRun, RunnerProfile } from '../types';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const wk = (n: number) => new Date(2026, 0, 5 + 7 * n, 12);
const isQuality = (r: PlanRun) => r.kind === 'tempo' || r.kind === 'intervals';

type Week = { runs: PlanRun[]; longestDone: number | null; held: number | null };

/**
 * Weeks of a program as the app would live them: each week is planned, some
 * of its runs are done, and the next week is worked out from what was done
 * (the reviewer's simulation). `does` picks the runs done each week.
 */
function live(first: Partial<RunnerProfile>, weeks: number, does: (runs: PlanRun[]) => PlanRun[]): Week[] {
  let p = { goal: '10k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', step: 0, ...first, startedOn: iso(wk(0)), stepWeek: iso(wk(0)) } as RunnerProfile;
  const weekMins: number[] = [];
  const longs: number[] = [];
  const out: Week[] = [];
  let idle = 0;
  for (let w = 0; w < weeks; w++) {
    const runs = planRunWeek(p, null, wk(w)).runs;
    const recentL = longs.slice(-3).filter((x) => x > 0);
    const recentW = weekMins.slice(-4).filter((x) => x > 0);
    out.push({ runs, longestDone: recentL.length ? Math.max(...recentL) : null, held: recentW.length ? Math.max(...recentW) : null });
    const done = does(runs).filter((r) => r.kind !== 'race');
    weekMins.push(done.reduce((sum, r) => sum + runningMinutes(r), 0));
    longs.push(Math.max(0, ...done.map(runningMinutes)));
    idle = done.length ? 0 : idle + 1;
    const l3 = longs.slice(-3).filter((x) => x > 0);
    const w4 = weekMins.slice(-4).filter((x) => x > 0);
    const last: LastWeekRuns = {
      planned: runs.length,
      completed: done.length,
      efforts: done.map(() => 'right'),
      longRunHard: false,
      weeksSinceLastRun: idle,
      easyWeeks: 0,
      longRunMissed: runs.some((r) => r.kind === 'long') && !done.some((r) => r.kind === 'long'),
      longestRecentMin: l3.length ? Math.max(...l3) : null,
      mostRecentWeekMin: w4.length ? Math.max(...w4) : null,
    };
    p = advanceRunner(p, last, wk(w + 1), null);
  }
  return out;
}

const skipOneEasy = (runs: PlanRun[]) => {
  const i = runs.findIndex((r) => r.kind === 'easy');
  return runs.filter((_, j) => j !== i);
};
const mins = (w: Week) => w.runs.map((r) => `${r.kind[0]}${runningMinutes(r)}`).join(' ');

describe('a held week keeps the long run before it keeps the tempo', () => {
  it('the reviewer’s runner (10k, three runs, skips one easy run a week): week 9 was [e22 t28 l30] after long runs of 35 to 37', () => {
    const weeks = live({}, 16, skipOneEasy);
    expect(weeks.slice(5, 8).map((w) => longMinutes(w.runs))).toEqual([35, 35, 37]);
    // The tempo goes, the easy runs give up the minutes, and the long run is the plan's own for the week.
    expect(mins(weeks[8])).toBe('e23 e23 l34');
    expect(trainingMinutes(weeks[8].runs)).toBeLessThanOrEqual(80);
  });

  it('in no week of any of these programs is there a tempo beside a long run cut below the longest run done lately', () => {
    const programs: Partial<RunnerProfile>[] = [
      {},
      { runsPerWeek: 4 },
      { goal: '5k' },
      { goal: 'half', ability: 'run_60min' },
      { goal: 'half', ability: 'run_60min', runsPerWeek: 4 },
      { goal: 'half', ability: 'run_60min', raceDate: iso(new Date(2026, 0, 5 + 7 * 11 + 6)) },
    ];
    const habits: ((runs: PlanRun[]) => PlanRun[])[] = [
      (r) => r,
      skipOneEasy,
      // Skips every easy run: the long run and the session only.
      (r) => r.filter((x) => x.kind !== 'easy'),
    ];
    let checked = 0;
    for (const first of programs) {
      // The plan as designed, every run done. Its peak and taper weeks have a shorter long run of their own.
      const designed = new Set(live(first, 18, (r) => r).map(mins));
      for (const does of habits) {
        for (const w of live(first, 18, does)) {
          const long = longMinutes(w.runs);
          if (!long || w.longestDone === null || !w.runs.some(isQuality)) continue;
          checked++;
          // A tempo beside a long run shorter than one done lately is only ever the plan's own week, never the hold's doing.
          if (long < w.longestDone) expect({ week: mins(w), designed: designed.has(mins(w)) }).toEqual({ week: mins(w), designed: true });
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('directly: the same squeeze with and without knowing the longest run done', () => {
    const weeks = live({}, 9, skipOneEasy);
    // Rebuild the profile as it stood going into week 9 and hold it both ways.
    let p = { goal: '10k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', step: 8, startedOn: iso(wk(0)), stepWeek: iso(wk(8)) } as RunnerProfile;
    const plain = planRunWeek(p, null, wk(8)).runs;
    expect(plain.some(isQuality)).toBe(true);
    const total = trainingMinutes(plain);
    // Just under the plan's week: a little has to come off, so the tempo would stay.
    const recent = Math.floor((total - 8) / 1.1);
    const blind = planRunWeek(heldToRecent(p, { mostRecentWeekMin: recent }, wk(8), null), null, wk(8)).runs;
    expect(blind.some(isQuality)).toBe(true);
    expect(longMinutes(blind)).toBeLessThan(longMinutes(plain));
    // Told that a long run as long as the plan's was done lately: the tempo goes and the long run stays whole.
    const seeing = planRunWeek(heldToRecent(p, { mostRecentWeekMin: recent, longestRecentMin: longMinutes(plain) + 3 }, wk(8), null), null, wk(8)).runs;
    expect(seeing.some(isQuality)).toBe(false);
    expect(longMinutes(seeing)).toBe(longMinutes(plain));
    expect(trainingMinutes(seeing)).toBeLessThanOrEqual(Math.max(Math.floor(recent * 1.1), 80));
    expect(Math.min(...seeing.map(runningMinutes))).toBeGreaterThanOrEqual(10);
    // The long runs done lately were all shorter than the trimmed one: nothing to protect, and the tempo stays as before.
    const short = planRunWeek(heldToRecent(p, { mostRecentWeekMin: recent, longestRecentMin: longMinutes(blind) - 2 }, wk(8), null), null, wk(8)).runs;
    expect(short.map(runningMinutes)).toEqual(blind.map(runningMinutes));
    expect(short.some(isQuality)).toBe(true);
    // A week that needs nothing off is left alone either way.
    p = { ...p };
    expect(heldToRecent(p, { mostRecentWeekMin: total, longestRecentMin: 200 }, wk(8), null)).toBe(p);
    expect(weeks).toHaveLength(9);
  });
});
