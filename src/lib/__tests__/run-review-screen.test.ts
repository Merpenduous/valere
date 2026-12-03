// The run screen and the review fixes, together: what the guided timer saves
// must come through the tightened cleaner untouched, and must be counted the
// way the program now counts a run as done (a run that was finished counts, a
// run stopped early does not).
import { describe, expect, it } from '@jest/globals';

import { cleanEntry, fromForm } from '../cardio';
import { lastWeekRuns } from '../run';
import { manualRunForm, timerRunForm, withRunFeel } from '../run-log';
import { runCardio } from '../run-plan';
import { advanceKind, advanceRunner, plannedMinutes, planRunWeek } from '../run-program';
import { flattenRun, isEarlyStop, pause, resume, start, summarise, totalSeconds } from '../run-timer';
import type { CardioEntry, PlanRun, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

const MONDAY = '2026-11-16';
const at = (dayOfWeek: number, hour = 7) => new Date(2026, 10, 16 + dayOfWeek, hour, 0);
const NEXT = new Date(2026, 10, 23, 9, 0);

const beginner: RunnerProfile = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, surface: 'outdoor', startedOn: MONDAY, step: 0, stepWeek: MONDAY };
const racer: RunnerProfile = { goal: '10k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-10-05', step: 6, stepWeek: MONDAY, longRunDay: 5 };

function planOf(runs: PlanRun[]): WeeklyPlan {
  return {
    weekStart: MONDAY,
    rationale: '',
    source: 'rules',
    days: runs.map((run, i) => ({ id: `day-${i * 2}`, dayOfWeek: i * 2, title: 'Run', exercises: [], cardio: [runCardio(run, 'outdoor')] })),
  };
}

let nextId = 0;
function saved(dayOfWeek: number, entry: CardioEntry): WorkoutSession {
  const startedAt = at(dayOfWeek).toISOString();
  // What the store keeps: every entry goes through the cleaner on its way in.
  return { id: `s${nextId++}`, userId: 'u', loggedBy: 'u', planDayId: `day-${dayOfWeek}`, title: 'Run', startedAt, finishedAt: startedAt, sets: [], cardio: [cleanEntry(entry)] };
}

/** The entry the run screen saves for a guided run followed for `seconds`, with `pausedSec` of pause on top. */
function guided(run: PlanRun, seconds: number, pausedSec = 0): CardioEntry {
  const t0 = at(0).getTime();
  let clock = start(t0);
  if (pausedSec) clock = resume(pause(clock, t0 + 60_000), t0 + 60_000 + pausedSec * 1000);
  const summary = summarise(run, clock, t0 + (seconds + pausedSec) * 1000);
  const res = fromForm(withRunFeel(timerRunForm(run, 'outdoor', summary), { effort: 'right', notes: 'Felt fine 😀' }));
  if ('error' in res) throw new Error(res.error);
  return res.entry;
}

describe('what the run screen saves', () => {
  const weeks: [string, PlanRun[]][] = [
    ['run/walk', planRunWeek(beginner, null, at(0)).runs],
    ['10K with a tempo run', planRunWeek(racer, null, at(0)).runs],
  ];

  it('comes through the cleaner exactly as it was saved', () => {
    for (const [, runs] of weeks) {
      for (const run of runs) {
        for (const seconds of [90, Math.round(totalSeconds(run) / 2), totalSeconds(run), totalSeconds(run) + 3600]) {
          const entry = guided(run, seconds, 45);
          expect(cleanEntry(entry)).toEqual(entry);
          expect(entry.run).toMatchObject({ kind: run.kind, source: 'timer', plannedMinutes: plannedMinutes(run), stepsTotal: flattenRun(run).length });
          expect(entry.run!.stepsDone).toBeLessThanOrEqual(entry.run!.stepsTotal!);
        }
        const typed = fromForm({ ...manualRunForm(runCardio(run, 'outdoor'), 'outdoor') });
        if ('error' in typed) throw new Error(typed.error);
        expect(cleanEntry(typed.entry)).toEqual(typed.entry);
      }
    }
  });

  it('counts a guided run that was finished, and moves the program on', () => {
    for (const [name, runs] of weeks) {
      const plan = planOf(runs);
      const sessions = runs.map((run, i) => saved(i * 2, guided(run, totalSeconds(run), 120)));
      const last = lastWeekRuns(sessions, plan, MONDAY, NEXT, 3);
      expect([name, last.planned, last.completed]).toEqual([name, 3, 3]);
      expect(advanceKind(last)).toBe('advance');
    }
    const runs = weeks[0][1];
    const sessions = runs.map((run, i) => saved(i * 2, guided(run, totalSeconds(run))));
    expect(advanceRunner(beginner, lastWeekRuns(sessions, planOf(runs), MONDAY, NEXT, 3), NEXT).step).toBe(1);
  });

  it('counts a run that was stopped once the running was done, with only the cool-down walk left', () => {
    for (const [name, runs] of weeks) {
      const sessions = runs.map((run, i) => saved(i * 2, guided(run, totalSeconds(run) - 300)));
      expect([name, lastWeekRuns(sessions, planOf(runs), MONDAY, NEXT, 3).completed]).toEqual([name, 3]);
    }
  });

  it('does not count a guided run that was stopped early, and repeats the week', () => {
    for (const [name, runs] of weeks) {
      const plan = planOf(runs);
      // Stopped in the warm-up walk, and stopped a few minutes into the run itself.
      for (const seconds of [90, 300 + 240]) {
        const sessions = runs.map((run, i) => saved(i * 2, guided(run, seconds)));
        const last = lastWeekRuns(sessions, plan, MONDAY, NEXT, 3);
        expect([name, seconds, last.completed]).toEqual([name, seconds, 0]);
        expect(advanceKind(last)).toBe('repeat');
      }
      // The screen itself asks before logging the shortest of these.
      expect(isEarlyStop(summarise(runs[0], start(0), 90_000))).toBe(true);
    }
    const runs = weeks[0][1];
    const sessions = runs.map((run, i) => saved(i * 2, guided(run, 90)));
    expect(advanceRunner(beginner, lastWeekRuns(sessions, planOf(runs), MONDAY, NEXT, 3), NEXT).step).toBe(0);
  });

  it('does not count a timer left paused as time spent running', () => {
    const runs = weeks[1][1];
    // Two minutes of moving, then the phone sat paused for an hour before the run was logged.
    const sessions = runs.map((run, i) => saved(i * 2, guided(run, 120, 3600)));
    expect(lastWeekRuns(sessions, planOf(runs), MONDAY, NEXT, 3).completed).toBe(0);
  });
});
