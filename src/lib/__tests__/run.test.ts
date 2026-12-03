import { describe, expect, it } from '@jest/globals';

import { cleanPlanRun, cleanRunDetail, cleanRunnerProfile, isRunMachine, lastWeekRuns, paceSecPerMile, plannedRunCount, runEntries } from '../run';
import { advanceKind, advanceRunner } from '../run-program';
import type { CardioEntry, Effort, PlanRun, RunDetail, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

let nextId = 0;
/** A finished workout at 7:00 on a local day, with these cardio entries. */
function on(year: number, month: number, day: number, cardio: CardioEntry[], finished = true): WorkoutSession {
  const startedAt = new Date(year, month - 1, day, 7, 0).toISOString();
  return { id: `s${nextId++}`, userId: 'u', loggedBy: 'u', planDayId: null, title: 'Run', startedAt, finishedAt: finished ? startedAt : null, sets: [], cardio };
}

function ran(kind: RunDetail['kind'] = 'easy', effort: Effort | null = null, extra: Partial<CardioEntry> = {}): CardioEntry {
  return { machine: 'outdoor', durationSec: 1800, distance: 3, run: { kind, source: 'manual', effort }, ...extra };
}

const planRun = (kind: PlanRun['kind']): PlanRun => ({ kind, blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1200 }] }], distanceMi: null, week: 1, of: 8 });
const day = (dayOfWeek: number, kind: PlanRun['kind'] | null) => ({
  id: `day-${dayOfWeek}`,
  dayOfWeek,
  title: 'Day',
  exercises: [],
  cardio: [kind ? { machine: 'outdoor' as const, name: 'Run', minutes: 20, cue: '', run: planRun(kind) } : { machine: 'bike' as const, name: 'Ride', minutes: 20, cue: '' }],
});
/** Three runs and a bike ride. */
const plan: WeeklyPlan = { weekStart: '2026-11-16', rationale: '', source: 'rules', days: [day(0, 'easy'), day(2, 'easy'), day(3, null), day(5, 'long')] };
/** A week on the run/walk ladder: three sessions, all the same. */
const ladder: WeeklyPlan = { ...plan, days: [day(0, 'run_walk'), day(2, 'run_walk'), day(4, 'run_walk')] };

// Monday 16 November 2026 is the week being looked back on; "now" is the Monday after.
const WEEK = '2026-11-16';
const now = new Date(2026, 10, 23, 9, 0);

describe('cleaners', () => {
  it('know which machines a run can be logged on', () => {
    expect(['outdoor', 'treadmill', 'bike', 'elliptical', 'rower', 'stairs', 'other', undefined].map(isRunMachine)).toEqual([true, true, false, false, false, false, false, false]);
  });

  it('never return undefined values, so Firestore and the phone store the same thing', () => {
    const detail = cleanRunDetail({ kind: 'easy', source: 'manual', effort: undefined, notes: undefined, plannedMinutes: undefined, splits: undefined });
    expect(Object.keys(detail!)).toEqual(['kind', 'source']);
    const runner = cleanRunnerProfile({ goal: '5k', ability: 'none', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-11-02', step: 0, stepWeek: '2026-11-02', raceDate: null, runDays: [] });
    expect(Object.values(runner!)).not.toContain(undefined);
    expect(Object.keys(runner!).sort()).toEqual(['ability', 'goal', 'runsPerWeek', 'startedOn', 'step', 'stepWeek', 'surface']);
    expect(Object.values(cleanPlanRun(planRun('easy'))!)).not.toContain(undefined);
  });

  it('turn away anything that is not an object', () => {
    for (const raw of [null, undefined, 'x', 3, true, [], () => 1]) {
      expect(cleanRunDetail(raw)).toBeNull();
      expect(cleanPlanRun(raw)).toBeNull();
      expect(cleanRunnerProfile(raw)).toBeNull();
    }
  });

  it('keep zero as a real number in run details', () => {
    expect(cleanRunDetail({ kind: 'run_walk', source: 'timer', stepsDone: 0, stepsTotal: 8 })).toEqual({ kind: 'run_walk', source: 'timer', stepsDone: 0, stepsTotal: 8 });
  });
});

describe('runEntries', () => {
  it('lists logged runs newest first with pace worked out, leaving out walks, other cardio and unfinished workouts', () => {
    const sessions = [
      on(2026, 11, 16, [ran('easy', 'easy'), { machine: 'outdoor', durationSec: 900, distance: 0.7 }]),
      on(2026, 11, 18, [ran('long', 'hard', { machine: 'treadmill', durationSec: 2700, distance: 4.5 })]),
      on(2026, 11, 19, [{ machine: 'bike', durationSec: 1200, run: { kind: 'easy', source: 'manual' } }]),
      on(2026, 11, 20, [ran('tempo')], false),
    ];
    const runs = runEntries(sessions);
    expect(runs.map((r) => [r.at, r.machine, r.kind, r.source, r.durationSec, r.distanceMi, r.paceSecPerMi, r.effort])).toEqual([
      [sessions[1].startedAt, 'treadmill', 'long', 'manual', 2700, 4.5, 600, 'hard'],
      [sessions[0].startedAt, 'outdoor', 'easy', 'manual', 1800, 3, 600, 'easy'],
    ]);
    expect(runs[0].sessionId).toBe(sessions[1].id);
    expect(runs[0].entry).toBe(sessions[1].cardio![0]);
  });

  it('has no pace without both a time and a distance', () => {
    expect(paceSecPerMile({ durationSec: 1800, distance: 3 })).toBe(600);
    expect(paceSecPerMile({ durationSec: 1800 })).toBeNull();
    expect(paceSecPerMile({ durationSec: 1800, distance: 0 })).toBeNull();
    expect(paceSecPerMile({ durationSec: 0, distance: 3 })).toBeNull();
    const [r] = runEntries([on(2026, 11, 16, [{ machine: 'outdoor', durationSec: 1800, run: { kind: 'free', source: 'manual' } }])]);
    expect([r.distanceMi, r.paceSecPerMi, r.effort]).toEqual([null, null, null]);
  });

  it('copes with workouts from before cardio existed', () => {
    expect(runEntries([{ ...on(2026, 11, 16, []), cardio: undefined }])).toEqual([]);
  });
});

describe('lastWeekRuns', () => {
  it('counts the runs on the plan, not the other cardio', () => {
    expect(plannedRunCount(plan)).toBe(3);
    expect(plannedRunCount(null)).toBe(0);
    expect(plannedRunCount({ days: [{ id: 'd', dayOfWeek: 0, title: '', exercises: [] }] })).toBe(0);
  });

  it('sums up a full week: every run done, with how each felt', () => {
    const sessions = [on(2026, 11, 16, [ran('easy', 'easy')]), on(2026, 11, 18, [ran('easy', 'right')]), on(2026, 11, 21, [ran('long', 'right')])];
    const last = lastWeekRuns(sessions, plan, WEEK, now);
    expect(last).toEqual({
      planned: 3,
      completed: 3,
      efforts: expect.arrayContaining(['easy', 'right', 'right']),
      longRunHard: false,
      longRunMissed: false,
      weeksSinceLastRun: 0,
      easyWeeks: 0,
      // Typed in by hand, so the 30 minutes are taken as typed.
      longestRecentMin: 30,
      // Three runs of 30 minutes: the most running done in a week lately.
      mostRecentWeekMin: 90,
    });
    expect(last.efforts).toHaveLength(3);
    expect(advanceKind(last)).toBe('advance');
  });

  it('uses Monday to Sunday weeks in local time', () => {
    const sessions = [
      on(2026, 11, 15, [ran()]), // Sunday before
      on(2026, 11, 16, [ran()]), // Monday
      on(2026, 11, 22, [ran()]), // Sunday
      on(2026, 11, 23, [ran()]), // Monday after
    ];
    expect(lastWeekRuns(sessions, plan, WEEK, now).completed).toBe(2);
    const lateSunday: WorkoutSession = { ...on(2026, 11, 22, [ran()]), startedAt: new Date(2026, 10, 22, 23, 59).toISOString() };
    expect(lastWeekRuns([lateSunday], plan, WEEK, now).completed).toBe(1);
  });

  it('leaves out efforts nobody gave, walks, and unfinished workouts', () => {
    const sessions = [
      on(2026, 11, 16, [ran('easy'), { machine: 'outdoor', durationSec: 900 }]),
      on(2026, 11, 18, [ran('easy', 'hard')]),
      on(2026, 11, 19, [ran('easy', 'hard')], false),
    ];
    expect(lastWeekRuns(sessions, plan, WEEK, now)).toMatchObject({ completed: 2, efforts: ['hard'] });
  });

  it('flags a long run that felt hard, and only the long run', () => {
    const hardLong = lastWeekRuns([on(2026, 11, 16, [ran('easy', 'easy')]), on(2026, 11, 18, [ran('easy', 'easy')]), on(2026, 11, 21, [ran('long', 'hard')])], plan, WEEK, now);
    expect(hardLong.longRunHard).toBe(true);
    expect(advanceKind(hardLong)).toBe('repeat_lighter');
    const hardEasy = lastWeekRuns([on(2026, 11, 16, [ran('easy', 'hard')]), on(2026, 11, 18, [ran('easy', 'easy')]), on(2026, 11, 21, [ran('long', 'right')])], plan, WEEK, now);
    expect(hardEasy.longRunHard).toBe(false);
    expect(advanceKind(hardEasy)).toBe('advance');
  });

  it('counts weeks away, including weeks after the one being looked back on', () => {
    const sessions = [on(2026, 11, 16, [ran()]), on(2026, 11, 18, [ran()]), on(2026, 11, 21, [ran('long')])];
    const at = (weeksLater: number) => lastWeekRuns(sessions, plan, WEEK, new Date(2026, 10, 23 + 7 * weeksLater, 9, 0));
    expect(at(0).weeksSinceLastRun).toBe(0);
    expect(at(1)).toMatchObject({ completed: 3, weeksSinceLastRun: 1 });
    expect(at(2).weeksSinceLastRun).toBe(2);
    expect(at(4).weeksSinceLastRun).toBe(4);
    expect([at(1), at(2), at(4)].map(advanceKind)).toEqual(['repeat', 'step_back', 'restart']);
  });

  it('counts back to the last run before the week when the week itself was missed', () => {
    const sessions = [on(2026, 11, 4, [ran()])];
    expect(lastWeekRuns(sessions, plan, WEEK, now)).toMatchObject({ completed: 0, efforts: [], weeksSinceLastRun: 2 });
    // A run in the week being planned says nothing about last week.
    expect(lastWeekRuns([...sessions, on(2026, 11, 23, [ran()])], plan, WEEK, now).weeksSinceLastRun).toBe(2);
  });

  it('counts someone who has never logged a run from the week being looked back on', () => {
    expect(lastWeekRuns([], plan, WEEK, now)).toEqual({ planned: 3, completed: 0, efforts: [], longRunHard: false, longRunMissed: true, weeksSinceLastRun: 1, easyWeeks: 0, longestRecentMin: null, mostRecentWeekMin: null });
    expect(lastWeekRuns([], plan, WEEK, new Date(2026, 11, 7, 9, 0)).weeksSinceLastRun).toBe(3);
    expect(advanceKind(lastWeekRuns([], plan, WEEK, now))).toBe('repeat');
  });

  it('counts weeks in a row where every run was done and felt easy', () => {
    const easyWeek = (monday: number) => [on(2026, 11, monday, [ran('run_walk', 'easy')]), on(2026, 11, monday + 2, [ran('run_walk', 'easy')]), on(2026, 11, monday + 4, [ran('run_walk', 'easy')])];
    const two = lastWeekRuns([...easyWeek(9), ...easyWeek(16)], ladder, WEEK, now);
    expect(two.easyWeeks).toBe(2);
    expect(advanceKind(two)).toBe('skip_stage');
    expect(lastWeekRuns(easyWeek(16), ladder, WEEK, now).easyWeeks).toBe(1);
    expect(advanceKind(lastWeekRuns(easyWeek(16), ladder, WEEK, now))).toBe('advance');
    // A week with a run missing, a run with no effort given, or one that was not easy breaks the streak.
    const missing = [...easyWeek(9).slice(1), ...easyWeek(16)];
    expect(lastWeekRuns(missing, ladder, WEEK, now).easyWeeks).toBe(1);
    const unsaid = [...easyWeek(16).slice(1), on(2026, 11, 16, [ran('run_walk')])];
    expect(lastWeekRuns(unsaid, ladder, WEEK, now).easyWeeks).toBe(0);
    const right = [...easyWeek(16).slice(1), on(2026, 11, 16, [ran('run_walk', 'right')])];
    expect(lastWeekRuns(right, ladder, WEEK, now).easyWeeks).toBe(0);
    // With no plan for the week, the runner's runs a week stand in for it.
    expect(lastWeekRuns(easyWeek(16), null, WEEK, now)).toMatchObject({ planned: 3, completed: 3, easyWeeks: 1 });
    expect(lastWeekRuns(easyWeek(16), null, WEEK, now, 4)).toMatchObject({ planned: 4, completed: 3, easyWeeks: 0 });
    expect(lastWeekRuns(easyWeek(16), { ...ladder, weekStart: '2026-11-09' }, WEEK, now, 4)).toMatchObject({ planned: 4, completed: 3 });
  });

  it('feeds advanceRunner, which moves on once a week and not again in the same week', () => {
    const runner: RunnerProfile = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, surface: 'outdoor', startedOn: WEEK, step: 0, stepWeek: WEEK };
    const sessions = [on(2026, 11, 16, [ran('run_walk', 'right')]), on(2026, 11, 18, [ran('run_walk', 'right')]), on(2026, 11, 20, [ran('run_walk', 'right')])];
    // Still in the same week: nothing changes, whatever the tally says.
    const sameWeek = new Date(2026, 10, 20, 9, 0);
    expect(advanceRunner(runner, lastWeekRuns(sessions, ladder, runner.stepWeek, sameWeek), sameWeek)).toBe(runner);
    const next = advanceRunner(runner, lastWeekRuns(sessions, ladder, runner.stepWeek, now), now);
    expect(next).toMatchObject({ step: 1, stepWeek: '2026-11-23', slow: false, quality: 'all' });
    expect(next.lighter ?? false).toBe(false);
    expect(advanceRunner(next, lastWeekRuns(sessions, ladder, next.stepWeek, now), now)).toBe(next);
  });

  it('does not fall over on a bad week start or a workout with a bad date', () => {
    const odd = { ...on(2026, 11, 16, [ran()]), startedAt: 'not a date' };
    expect(lastWeekRuns([odd], plan, 'nope', now)).toEqual({ planned: 3, completed: 0, efforts: [], longRunHard: false, longRunMissed: false, weeksSinceLastRun: 0, easyWeeks: 0, longestRecentMin: null, mostRecentWeekMin: null });
  });
});
