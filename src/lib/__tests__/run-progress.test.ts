import { describe, expect, it } from '@jest/globals';

import { mondayOf } from '../plan';
import { type LoggedRun, runEntries } from '../run';
import {
  nextPlannedRun,
  paceGroup,
  paceTrend,
  raceCountdown,
  runBests,
  runTotals,
  runWeekStatus,
  weeklyChartMetric,
  weeklyRunTotals,
} from '../run-progress';
import type { CardioEntry, PlanRun, RunDetail, WeeklyPlan, WorkoutSession } from '../types';

// Every date here is built from local parts, so the suite means the same thing
// in any time zone. It is run under UTC, America/Chicago and Pacific/Auckland.

let nextId = 0;
type Opts = { kind?: RunDetail['kind']; min?: number; mi?: number | null; hour?: number; minute?: number; machine?: CardioEntry['machine']; planDayId?: string | null };

/** A finished workout holding one run, started at a local time. */
function ranOn(year: number, month: number, day: number, o: Opts = {}): WorkoutSession {
  const startedAt = new Date(year, month - 1, day, o.hour ?? 7, o.minute ?? 0).toISOString();
  const entry: CardioEntry = { machine: o.machine ?? 'outdoor', durationSec: (o.min ?? 30) * 60, run: { kind: o.kind ?? 'easy', source: 'manual' } };
  if (o.mi !== null) entry.distance = o.mi ?? 3;
  return { id: `s${nextId++}`, userId: 'u', loggedBy: 'u', planDayId: o.planDayId ?? null, title: 'Run', startedAt, finishedAt: startedAt, sets: [], cardio: [entry] };
}

const runs = (sessions: WorkoutSession[]): LoggedRun[] => runEntries(sessions);

// Wednesday 2 December 2026. Its week starts Monday 30 November.
const now = new Date(2026, 11, 2, 12, 0);

describe('weeklyRunTotals', () => {
  it('gives every week, oldest first, with empty weeks as zeros', () => {
    const weeks = weeklyRunTotals(runs([ranOn(2026, 12, 1, { min: 30, mi: 3 }), ranOn(2026, 11, 18, { min: 20, mi: 2 }), ranOn(2026, 11, 20, { min: 25, mi: 2.5 })]), now, 4);
    expect(weeks.map((w) => w.weekStart)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(weeks.map((w) => w.runs)).toEqual([0, 2, 0, 1]);
    expect(weeks.map((w) => w.miles)).toEqual([0, 4.5, 0, 3]);
    expect(weeks.map((w) => w.seconds)).toEqual([0, 2700, 0, 1800]);
  });

  it('is eight weeks unless told otherwise, and all zeros with no runs', () => {
    const weeks = weeklyRunTotals([], now);
    expect(weeks).toHaveLength(8);
    expect(weeks[0].weekStart).toBe('2026-10-12');
    expect(weeks[7].weekStart).toBe('2026-11-30');
    expect(weeks.every((w) => w.runs === 0 && w.miles === 0 && w.seconds === 0 && w.withDistance === 0)).toBe(true);
  });

  it('puts a run late on Sunday and one early on Monday in different weeks', () => {
    const weeks = weeklyRunTotals(runs([ranOn(2026, 11, 29, { hour: 23, minute: 30, mi: 1 }), ranOn(2026, 11, 30, { hour: 0, minute: 30, mi: 2 })]), now, 2);
    expect(weeks.map((w) => [w.weekStart, w.runs, w.miles])).toEqual([
      ['2026-11-23', 1, 1],
      ['2026-11-30', 1, 2],
    ]);
  });

  it('counts time from every run but miles only from runs that have a distance', () => {
    const weeks = weeklyRunTotals(runs([ranOn(2026, 12, 1, { min: 30, mi: null, machine: 'treadmill' }), ranOn(2026, 11, 30, { min: 20, mi: 2 })]), now, 1);
    expect(weeks).toEqual([{ weekStart: '2026-11-30', miles: 2, seconds: 3000, runs: 2, withDistance: 1 }]);
  });

  it('adds typed-in miles without binary noise', () => {
    const weeks = weeklyRunTotals(runs([ranOn(2026, 12, 1, { mi: 0.1 }), ranOn(2026, 11, 30, { mi: 0.2 })]), now, 1);
    expect(weeks[0].miles).toBe(0.3);
  });

  it('crosses the end of the year', () => {
    // Thursday 7 January 2027. The week before starts Monday 28 December 2026.
    const jan = new Date(2027, 0, 7, 9, 0);
    const weeks = weeklyRunTotals(runs([ranOn(2026, 12, 31, { mi: 2 }), ranOn(2027, 1, 1, { mi: 3 }), ranOn(2027, 1, 4, { mi: 4 }), ranOn(2026, 12, 27, { mi: 5 })]), jan, 3);
    expect(weeks.map((w) => [w.weekStart, w.runs, w.miles])).toEqual([
      ['2026-12-21', 1, 5],
      ['2026-12-28', 2, 5],
      ['2027-01-04', 1, 4],
    ]);
  });

  it('keeps seven-day weeks across the clock changes', () => {
    // Clocks change on 8 March and 1 November 2026 in Chicago, and on 5 April and 27 September 2026 in Auckland.
    for (const [y, m, d] of [[2026, 3, 20], [2026, 4, 20], [2026, 10, 10], [2026, 11, 20]]) {
      for (const hour of [0, 12, 23]) {
        const at = new Date(y, m - 1, d, hour, 30);
        const weeks = weeklyRunTotals([], at, 8).map((w) => w.weekStart);
        expect(new Set(weeks).size).toBe(8);
        expect(weeks[7]).toBe(mondayOf(at));
        for (let i = 0; i < 8; i++) {
          const monday = new Date(Number(weeks[i].slice(0, 4)), Number(weeks[i].slice(5, 7)) - 1, Number(weeks[i].slice(8, 10)));
          expect(monday.getDay()).toBe(1);
          expect(mondayOf(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7 * (7 - i)))).toBe(weeks[7]);
        }
      }
    }
  });

  it('files runs on the days around a clock change in the right week', () => {
    // Sunday 1 November 2026 (clocks go back in Chicago) and Monday 2 November.
    const at = new Date(2026, 10, 4, 12, 0);
    const weeks = weeklyRunTotals(runs([ranOn(2026, 11, 1, { hour: 1, minute: 30, mi: 1 }), ranOn(2026, 11, 1, { hour: 23, mi: 2 }), ranOn(2026, 11, 2, { hour: 0, minute: 15, mi: 4 })]), at, 2);
    expect(weeks.map((w) => [w.weekStart, w.runs, w.miles])).toEqual([
      ['2026-10-26', 2, 3],
      ['2026-11-02', 1, 4],
    ]);
  });

  it('leaves out runs before the first week, after this week, or with an unreadable date', () => {
    const odd = { ...runs([ranOn(2026, 12, 1)])[0], at: 'not a date' };
    const weeks = weeklyRunTotals([...runs([ranOn(2026, 11, 15), ranOn(2026, 12, 8)]), odd], now, 2);
    expect(weeks.map((w) => w.runs)).toEqual([0, 0]);
  });
});

describe('weeklyChartMetric', () => {
  it('shows miles when at least half the runs have a distance, and time when most have none', () => {
    expect(weeklyChartMetric([{ runs: 4, withDistance: 2 }])).toBe('distance');
    expect(weeklyChartMetric([{ runs: 3, withDistance: 1 }, { runs: 2, withDistance: 1 }])).toBe('time');
    expect(weeklyChartMetric([{ runs: 5, withDistance: 0 }])).toBe('time');
    expect(weeklyChartMetric([{ runs: 0, withDistance: 0 }])).toBe('distance');
    expect(weeklyChartMetric([])).toBe('distance');
  });
});

describe('this week against the plan', () => {
  const planRun = (kind: PlanRun['kind']): PlanRun => ({ kind, blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1200 }] }], distanceMi: null, week: 1, of: 8 });
  const runDay = (dayOfWeek: number) => ({ id: `day-${dayOfWeek}`, dayOfWeek, title: 'Easy run', exercises: [], cardio: [{ machine: 'outdoor' as const, name: 'Easy run', minutes: 30, cue: '', run: planRun('easy') }] });
  const liftDay = (dayOfWeek: number) => ({ id: `day-${dayOfWeek}`, dayOfWeek, title: 'Full body', exercises: [{ name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' }] });
  // Runs on Tuesday, Thursday and Saturday; lifts on Monday.
  const plan: WeeklyPlan = { weekStart: '2026-11-30', rationale: '', source: 'rules', days: [liftDay(0), runDay(1), runDay(3), runDay(5)] };

  it('counts the runs on the plan and the ones ticked off this week', () => {
    expect(runWeekStatus(plan, [], now)).toEqual({ done: 0, planned: 3, started: 0 });
    const done = [ranOn(2026, 12, 1, { planDayId: 'day-1' })];
    expect(runWeekStatus(plan, done, now)).toEqual({ done: 1, planned: 3, started: 0 });
    // Last week's run for the same plan day does not tick this week's.
    expect(runWeekStatus(plan, [ranOn(2026, 11, 24, { planDayId: 'day-1' })], now)).toEqual({ done: 0, planned: 3, started: 0 });
  });

  it('says nothing is planned without a plan, or with a plan from another week', () => {
    expect(runWeekStatus(null, [], now)).toEqual({ done: 0, planned: 0, started: 0 });
    expect(runWeekStatus({ ...plan, weekStart: '2026-11-23' }, [], now)).toEqual({ done: 0, planned: 0, started: 0 });
    expect(nextPlannedRun({ ...plan, weekStart: '2026-11-23' }, [], now)).toBeNull();
    expect(nextPlannedRun(null, [], now)).toBeNull();
  });

  it('finds the next run still to do: today’s, or the first one later in the week', () => {
    // Wednesday: Tuesday's run was missed, so the next is Thursday's.
    expect(nextPlannedRun(plan, [], now)).toMatchObject({ day: { id: 'day-3' }, today: false });
    const thursday = new Date(2026, 11, 3, 8, 0);
    expect(nextPlannedRun(plan, [], thursday)).toMatchObject({ day: { id: 'day-3' }, today: true });
    const ranIt = [ranOn(2026, 12, 3, { planDayId: 'day-3' })];
    expect(nextPlannedRun(plan, ranIt, thursday)).toMatchObject({ day: { id: 'day-5' }, today: false });
    expect(nextPlannedRun(plan, [], new Date(2026, 11, 6, 8, 0))).toBeNull();
  });
});

describe('paceTrend', () => {
  /** Easy 3 mile runs on consecutive days in November 2026, at these minutes each. */
  const easyRuns = (minutes: number[], from = 2) => minutes.map((min, i) => ranOn(2026, 11, from + i, { min, mi: 3 }));

  it('gives the most recent runs with a pace, oldest first, worked out from time and distance', () => {
    const t = paceTrend(runs([ranOn(2026, 11, 20, { min: 30, mi: 3 }), ranOn(2026, 11, 10, { min: 33, mi: 3 }), ranOn(2026, 11, 25, { min: 20, mi: 2.5 })]), now);
    expect(t.points.map((p) => p.secPerMi)).toEqual([660, 600, 480]);
    expect(t.points.map((p) => p.kind)).toEqual(['easy', 'easy', 'easy']);
  });

  it('keeps only the last n', () => {
    const all = runs(easyRuns([40, 39, 38, 37, 36, 35, 34, 33, 32, 31, 30, 29]));
    expect(paceTrend(all, now).points).toHaveLength(10);
    expect(paceTrend(all, now).points[0].secPerMi).toBe(760);
    expect(paceTrend(all, now, 3).points.map((p) => p.secPerMi)).toEqual([620, 600, 580]);
  });

  it('leaves out runs with no distance, no time, or a pace nobody runs', () => {
    const t = paceTrend(
      runs([
        ranOn(2026, 11, 2, { min: 30, mi: null }),
        ranOn(2026, 11, 3, { min: 0, mi: 3 }),
        ranOn(2026, 11, 4, { min: 30, mi: 0 }),
        // 3:00 a mile: a typo.
        ranOn(2026, 11, 5, { min: 9, mi: 3 }),
        // 40:00 a mile: a stroll.
        ranOn(2026, 11, 6, { min: 40, mi: 1 }),
        // Exactly 4:00 and 30:00 are kept.
        ranOn(2026, 11, 7, { min: 12, mi: 3 }),
        ranOn(2026, 11, 8, { min: 30, mi: 1 }),
      ]),
      now,
    );
    expect(t.points.map((p) => p.secPerMi)).toEqual([240, 1800]);
  });

  it('leaves implausible runs in the history and the totals', () => {
    const all = runs([ranOn(2026, 11, 5, { min: 9, mi: 3 }), ranOn(2026, 11, 6, { min: 30, mi: 3 })]);
    expect(paceTrend(all, now).points).toHaveLength(1);
    expect(all).toHaveLength(2);
    expect(runTotals(all)).toMatchObject({ runs: 2, miles: 6 });
    expect(weeklyRunTotals(all, new Date(2026, 10, 6, 12, 0), 1)[0]).toMatchObject({ runs: 2, miles: 6 });
  });

  it('leaves out runs dated after now', () => {
    expect(paceTrend(runs([ranOn(2026, 12, 9, { min: 30, mi: 3 })]), now).points).toEqual([]);
  });

  it('says nothing with fewer than four runs of the same kind', () => {
    const none = { group: null, direction: null, line: null };
    expect(paceTrend([], now)).toEqual({ points: [], ...none });
    expect(paceTrend(runs(easyRuns([36, 33, 30])), now)).toMatchObject(none);
    // Six runs with a pace, but no four of them comparable.
    const mixed = runs([
      ranOn(2026, 11, 2, { kind: 'easy', min: 36 }),
      ranOn(2026, 11, 3, { kind: 'tempo', min: 27 }),
      ranOn(2026, 11, 4, { kind: 'run_walk', min: 45 }),
      ranOn(2026, 11, 5, { kind: 'easy', min: 33 }),
      ranOn(2026, 11, 6, { kind: 'tempo', min: 26 }),
      ranOn(2026, 11, 7, { kind: 'easy', min: 30 }),
    ]);
    expect(paceTrend(mixed, now)).toMatchObject(none);
    expect(paceTrend(mixed, now).points).toHaveLength(6);
  });

  it('says which way the pace is going from four runs of the same kind', () => {
    expect(paceTrend(runs(easyRuns([36, 35, 32, 31])), now)).toMatchObject({ group: 'easy', direction: 'quicker', line: 'Your easy runs are getting quicker.' });
    expect(paceTrend(runs(easyRuns([30, 31, 33, 34])), now)).toMatchObject({ direction: 'slower', line: 'Your easy runs are a little slower.' });
    // Within 2%: 30:00 and 30:15 for 3 miles.
    expect(paceTrend(runs(easyRuns([30, 30.25, 30.25, 30])), now)).toMatchObject({ direction: 'steady', line: 'Your easy runs are holding steady.' });
  });

  it('compares the earlier half with the later half, leaving out the middle of an odd number', () => {
    // First two 12:00 a mile, last two 10:00. The 20:00 run in the middle is in neither half.
    expect(paceTrend(runs(easyRuns([36, 36, 60, 30, 30])), now).direction).toBe('quicker');
  });

  it('counts a long run as an easy run, and nothing else', () => {
    expect(paceGroup('long')).toBe('easy');
    expect(['easy', 'run_walk', 'tempo', 'intervals', 'race', 'free'].map((k) => paceGroup(k as RunDetail['kind']))).toEqual(['easy', 'run_walk', 'tempo', 'intervals', 'race', 'free']);
    const t = paceTrend(runs([ranOn(2026, 11, 2, { min: 36 }), ranOn(2026, 11, 3, { kind: 'long', min: 72, mi: 6 }), ranOn(2026, 11, 4, { min: 33 }), ranOn(2026, 11, 5, { kind: 'long', min: 66, mi: 6 })]), now);
    expect(t).toMatchObject({ group: 'easy', direction: 'quicker' });
  });

  it('never compares a tempo run with a run/walk session', () => {
    // Run/walk sessions getting slower, with quick tempo runs in between and at the end.
    const sessions = [
      ranOn(2026, 11, 2, { kind: 'run_walk', min: 39 }),
      ranOn(2026, 11, 3, { kind: 'run_walk', min: 39 }),
      ranOn(2026, 11, 4, { kind: 'tempo', min: 24 }),
      ranOn(2026, 11, 5, { kind: 'run_walk', min: 42 }),
      ranOn(2026, 11, 6, { kind: 'run_walk', min: 42 }),
      ranOn(2026, 11, 7, { kind: 'tempo', min: 24 }),
      ranOn(2026, 11, 8, { kind: 'tempo', min: 24 }),
    ];
    const t = paceTrend(runs(sessions), now);
    // Across all seven the later runs are quicker. Among the run/walk sessions alone they are slower.
    expect(t).toMatchObject({ group: 'run_walk', direction: 'slower', line: 'Your run and walk sessions are a little slower.' });
    expect(t.points).toHaveLength(7);
  });

  it('with two kinds to choose from, speaks about the one with more runs, then the more recent', () => {
    const easy = easyRuns([36, 36, 33, 33], 2);
    const tempo = [27, 27, 30, 30].map((min, i) => ranOn(2026, 11, 10 + i, { kind: 'tempo', min, mi: 3 }));
    expect(paceTrend(runs([...easy, ...tempo]), now)).toMatchObject({ group: 'tempo', direction: 'slower', line: 'Your tempo runs are a little slower.' });
    expect(paceTrend(runs([...easy, ...tempo, ranOn(2026, 11, 1, { min: 36 })]), now)).toMatchObject({ group: 'easy', direction: 'quicker' });
  });

  it('names a run that was not on the plan plainly', () => {
    const free = [36, 36, 33, 33].map((min, i) => ranOn(2026, 11, 2 + i, { kind: 'free', min, mi: 3 }));
    expect(paceTrend(runs(free), now).line).toBe('Your runs are getting quicker.');
  });
});

describe('runBests', () => {
  it('has nothing to show with no runs', () => {
    expect(runBests([], now)).toEqual({ longestTime: null, longestDistance: null, mostRunsInWeek: null, streakWeeks: 0 });
  });

  it('finds the longest run by time and by distance, which need not be the same run', () => {
    const sessions = [ranOn(2026, 11, 10, { min: 50, mi: null }), ranOn(2026, 11, 17, { min: 40, mi: 4.2 }), ranOn(2026, 11, 24, { min: 35, mi: 3 })];
    const b = runBests(runs(sessions), now);
    expect(b.longestTime).toEqual({ seconds: 3000, at: sessions[0].startedAt, sessionId: sessions[0].id });
    expect(b.longestDistance).toEqual({ miles: 4.2, at: sessions[1].startedAt, sessionId: sessions[1].id });
  });

  it('has no longest distance when no run has one', () => {
    const b = runBests(runs([ranOn(2026, 11, 24, { mi: null, machine: 'treadmill' })]), now);
    expect(b.longestDistance).toBeNull();
    expect(b.longestTime?.seconds).toBe(1800);
  });

  it('leaves a record with the run that set it first', () => {
    const sessions = [ranOn(2026, 11, 24, { min: 30, mi: 3 }), ranOn(2026, 11, 10, { min: 30, mi: 3 })];
    const b = runBests(runs(sessions), now);
    expect(b.longestTime?.sessionId).toBe(sessions[1].id);
    expect(b.longestDistance?.sessionId).toBe(sessions[1].id);
  });

  it('finds the most runs in a week, the latest such week on a tie', () => {
    const sessions = [ranOn(2026, 11, 9), ranOn(2026, 11, 11), ranOn(2026, 11, 14), ranOn(2026, 11, 17), ranOn(2026, 11, 23), ranOn(2026, 11, 25), ranOn(2026, 11, 29)];
    expect(runBests(runs(sessions), now).mostRunsInWeek).toEqual({ runs: 3, weekStart: '2026-11-23' });
  });

  it('does not guess a longest stretch without walking', () => {
    expect(Object.keys(runBests(runs([ranOn(2026, 11, 24, { kind: 'run_walk' })]), now)).sort()).toEqual(['longestDistance', 'longestTime', 'mostRunsInWeek', 'streakWeeks']);
  });

  describe('streak', () => {
    it('counts weeks in a row with a run, ending this week', () => {
      expect(runBests(runs([ranOn(2026, 11, 18), ranOn(2026, 11, 25), ranOn(2026, 12, 1)]), now).streakWeeks).toBe(3);
    });

    it('is not broken by this week’s run not having happened yet', () => {
      expect(runBests(runs([ranOn(2026, 11, 18), ranOn(2026, 11, 25)]), now).streakWeeks).toBe(2);
    });

    it('stops at a week with no run', () => {
      // Nothing in the week of 16 November.
      const sessions = [ranOn(2026, 11, 3), ranOn(2026, 11, 10), ranOn(2026, 11, 25), ranOn(2026, 12, 1)];
      expect(runBests(runs(sessions), now).streakWeeks).toBe(2);
    });

    it('is zero once both this week and last week have no run', () => {
      expect(runBests(runs([ranOn(2026, 11, 3), ranOn(2026, 11, 10), ranOn(2026, 11, 17)]), now).streakWeeks).toBe(0);
    });

    it('counts several runs in a week once, and runs across the new year', () => {
      const jan = new Date(2027, 0, 7, 9, 0);
      const sessions = [ranOn(2026, 12, 22), ranOn(2026, 12, 23), ranOn(2026, 12, 31), ranOn(2027, 1, 5)];
      expect(runBests(runs(sessions), jan).streakWeeks).toBe(3);
    });

    it('counts across the clock changes', () => {
      // Weekly runs from late October to late November 2026, and through March and April.
      const autumn = [19, 26].map((d) => ranOn(2026, 10, d)).concat([2, 9, 16, 23, 30].map((d) => ranOn(2026, 11, d)));
      expect(runBests(runs(autumn), now).streakWeeks).toBe(7);
      const spring = [2, 9, 16, 23, 30].map((d) => ranOn(2026, 3, d)).concat([6, 13].map((d) => ranOn(2026, 4, d)));
      expect(runBests(runs(spring), new Date(2026, 3, 15, 12, 0)).streakWeeks).toBe(7);
    });
  });
});

describe('runTotals', () => {
  it('adds up every run', () => {
    expect(runTotals([])).toEqual({ runs: 0, miles: 0, seconds: 0, hours: 0, withDistance: 0 });
    const all = runs([ranOn(2026, 11, 3, { min: 30, mi: 3.1 }), ranOn(2026, 11, 10, { min: 45, mi: null }), ranOn(2026, 6, 1, { min: 33, mi: 3.25 })]);
    expect(runTotals(all)).toEqual({ runs: 3, miles: 6.4, seconds: 6480, hours: 1.8, withDistance: 2 });
  });

  it('leaves out workouts that were never finished, and cardio that is not a run', () => {
    const unfinished = { ...ranOn(2026, 11, 3), finishedAt: null };
    const walk: WorkoutSession = { ...ranOn(2026, 11, 4), cardio: [{ machine: 'outdoor', durationSec: 1800, distance: 1.5 }] };
    expect(runTotals(runs([unfinished, walk])).runs).toBe(0);
  });
});

describe('raceCountdown', () => {
  const race = (raceDate: string | null | undefined, at = now) => raceCountdown({ raceDate }, at);

  it('is null with no profile, no race date, or a date that is not a real day', () => {
    expect(raceCountdown(null, now)).toBeNull();
    expect(raceCountdown(undefined, now)).toBeNull();
    expect(race(null)).toBeNull();
    expect(race(undefined)).toBeNull();
    expect(race('')).toBeNull();
    expect(race('2026-02-30')).toBeNull();
    expect(race('12/11/2026')).toBeNull();
  });

  it('counts days under two weeks out', () => {
    expect(race('2026-12-11')).toEqual({ raceDate: '2026-12-11', days: 9, weeks: 1, when: 'ahead', label: '9 days to race day' });
    expect(race('2026-12-15')).toMatchObject({ days: 13, weeks: 1, label: '13 days to race day' });
    expect(race('2026-12-03')).toMatchObject({ days: 1, weeks: 0, when: 'ahead', label: 'Race day is tomorrow' });
  });

  it('counts weeks and days further out', () => {
    expect(race('2026-12-16')).toMatchObject({ days: 14, weeks: 2, label: '2 weeks to race day' });
    expect(race('2026-12-17')).toMatchObject({ days: 15, weeks: 2, label: '2 weeks and 1 day to race day' });
    expect(race('2027-03-14')).toMatchObject({ days: 102, weeks: 14, label: '14 weeks and 4 days to race day' });
  });

  it('knows race day itself, at any time of day', () => {
    for (const hour of [0, 6, 23]) {
      expect(race('2026-12-02', new Date(2026, 11, 2, hour, 30))).toEqual({ raceDate: '2026-12-02', days: 0, weeks: 0, when: 'today', label: 'Race day is today' });
    }
  });

  it('does not change through the day', () => {
    expect(race('2026-12-11', new Date(2026, 11, 2, 0, 5))?.days).toBe(9);
    expect(race('2026-12-11', new Date(2026, 11, 2, 23, 55))?.days).toBe(9);
  });

  it('says a race has passed instead of counting up', () => {
    expect(race('2026-12-01')).toEqual({ raceDate: '2026-12-01', days: -1, weeks: 0, when: 'past', label: 'Race day has passed' });
    expect(race('2026-06-06')).toMatchObject({ days: -179, weeks: 0, when: 'past' });
  });

  it('counts calendar days across a clock change and the new year', () => {
    // 20 October to 10 November 2026 spans the clocks going back in Chicago.
    expect(race('2026-11-10', new Date(2026, 9, 20, 23, 30))?.days).toBe(21);
    // 1 March to 22 March 2026 spans them going forward.
    expect(race('2026-03-22', new Date(2026, 2, 1, 0, 30))?.days).toBe(21);
    expect(race('2027-01-09', new Date(2026, 11, 26, 12, 0))).toMatchObject({ days: 14, label: '2 weeks to race day' });
  });
});
