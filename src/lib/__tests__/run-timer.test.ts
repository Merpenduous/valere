import { describe, expect, it } from '@jest/globals';

import { planRunWeek } from '../run-program';
import {
  clockText,
  EARLY_STOP_SEC,
  elapsedSec,
  flattenRun,
  isAbandoned,
  isEarlyStop,
  isPaused,
  movingSec,
  pause,
  resume,
  RUN_MAX_SEC,
  runOutline,
  skipStep,
  start,
  stepCue,
  stepLabel,
  stepLength,
  summarise,
  timerState,
  totalSeconds,
} from '../run-timer';
import type { PlanRun, RunKind, RunnerProfile, RunStepKind } from '../types';

// Real runs from the running program, as they reach the timer.
const WEEK = new Date(2026, 10, 16, 9, 0);
const beginner: RunnerProfile = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-11-16', step: 0, stepWeek: '2026-11-16' };
const racer: RunnerProfile = { goal: '10k', ability: 'run_30min', runsPerWeek: 4, surface: 'treadmill', startedOn: '2026-10-05', step: 5, stepWeek: '2026-11-16', longRunDay: 5 };
const find = (runs: PlanRun[], kind: RunKind): PlanRun => {
  const run = runs.find((r) => r.kind === kind);
  if (!run) throw new Error(`no ${kind} run in the week`);
  return run;
};
/** 5 min walk, 8 x (run 1, walk 2), 5 min walk: 18 steps, 34 minutes. */
const ladder = find(planRunWeek(beginner, null, WEEK).runs, 'run_walk');
/** 5 min walk, 21 min run, 5 min walk. */
const easy = find(planRunWeek({ ...racer, step: 6 }, null, WEEK).runs, 'easy');
/** Walk 5, run 6, steady 10, run 5, walk 5. */
const tempo = find(planRunWeek({ ...racer, step: 6 }, null, WEEK).runs, 'tempo');
/** Walk 5, run 5, 4 x (hard 2, easy 2), run 5, walk 5. Hard repeats only come into a plan with race day far enough off. */
const intervals = find(planRunWeek({ ...racer, step: 9, raceDate: '2027-03-13' }, null, WEEK).runs, 'intervals');

const T0 = Date.UTC(2026, 10, 16, 15, 0, 0);
const sec = (n: number) => n * 1000;
const kinds = (run: PlanRun) => flattenRun(run).map((s) => s.kind);

describe('flattenRun', () => {
  it('writes out a run/walk ladder rep by rep', () => {
    const steps = flattenRun(ladder);
    expect(steps).toHaveLength(18);
    expect(steps[0]).toEqual({ index: 0, kind: 'warmup', seconds: 300, startSec: 0, endSec: 300, rep: 1, reps: 1 });
    expect(steps[1]).toEqual({ index: 1, kind: 'run', seconds: 60, startSec: 300, endSec: 360, rep: 1, reps: 8 });
    expect(steps[2]).toEqual({ index: 2, kind: 'walk', seconds: 120, startSec: 360, endSec: 480, rep: 1, reps: 8 });
    expect(steps[15]).toMatchObject({ kind: 'run', rep: 8, reps: 8, startSec: 300 + 7 * 180 });
    expect(steps[17]).toEqual({ index: 17, kind: 'cooldown', seconds: 300, startSec: 1740, endSec: 2040, rep: 1, reps: 1 });
    expect(totalSeconds(ladder)).toBe(34 * 60);
  });

  it('keeps a continuous run as three steps', () => {
    expect(kinds(easy)).toEqual(['warmup', 'run', 'cooldown']);
    expect(flattenRun(easy)[1]).toMatchObject({ seconds: 1260, startSec: 300, endSec: 1560, rep: 1, reps: 1 });
  });

  it('lays out a tempo run with its steady middle', () => {
    expect(kinds(tempo)).toEqual(['warmup', 'run', 'tempo', 'run', 'cooldown']);
    expect(flattenRun(tempo)[2]).toMatchObject({ kind: 'tempo', seconds: 600, startSec: 660, endSec: 1260 });
    expect(totalSeconds(tempo)).toBe(1860);
  });

  it('writes out the hard and easy repeats of an interval run', () => {
    const steps = flattenRun(intervals);
    expect(kinds(intervals)).toEqual(['warmup', 'run', 'hard', 'recover', 'hard', 'recover', 'hard', 'recover', 'hard', 'recover', 'run', 'cooldown']);
    expect(steps[2]).toMatchObject({ kind: 'hard', rep: 1, reps: 4, startSec: 600, endSec: 720 });
    expect(steps[9]).toMatchObject({ kind: 'recover', rep: 4, reps: 4, endSec: 1560 });
    expect(totalSeconds(intervals)).toBe(2160);
  });

  it('has steps that follow one another with no gaps, and numbers them in order', () => {
    for (const run of [ladder, easy, tempo, intervals]) {
      const steps = flattenRun(run);
      steps.forEach((s, i) => {
        expect(s.index).toBe(i);
        expect(s.startSec).toBe(i === 0 ? 0 : steps[i - 1].endSec);
        expect(s.endSec - s.startSec).toBe(s.seconds);
      });
    }
  });

  it('leaves out anything that is not a real step', () => {
    const odd: PlanRun = { kind: 'easy', week: 1, of: 1, blocks: [{ reps: 0, steps: [{ kind: 'run', seconds: 60 }] }, { reps: 2, steps: [{ kind: 'run', seconds: 0 }, { kind: 'walk', seconds: 30 }] }] };
    expect(flattenRun(odd).map((s) => [s.kind, s.startSec, s.rep])).toEqual([
      ['walk', 0, 1],
      ['walk', 30, 2],
    ]);
    expect(flattenRun({ blocks: [] })).toEqual([]);
  });
});

describe('timerState', () => {
  it('starts on the first step with all of it left', () => {
    const s = timerState(ladder, 0);
    expect(s).toMatchObject({ secondsLeft: 300, index: 0, total: 18, progress: 0, done: false });
    expect(s.step?.kind).toBe('warmup');
    expect(s.next?.kind).toBe('run');
  });

  it('is exact at every step boundary: the next step has begun, with all of its time left', () => {
    for (const run of [ladder, easy, tempo, intervals]) {
      const steps = flattenRun(run);
      const length = totalSeconds(run);
      for (const step of steps) {
        const atStart = timerState(run, step.startSec);
        expect(atStart.index).toBe(step.index);
        expect(atStart.secondsLeft).toBe(step.seconds);
        expect(atStart.next?.index ?? null).toBe(step.index + 1 < steps.length ? step.index + 1 : null);
        expect(atStart.progress).toBeCloseTo(step.startSec / length, 10);
        // A hair before the end it is still this step.
        const justBefore = timerState(run, step.endSec - 0.001);
        expect(justBefore.index).toBe(step.index);
        expect(justBefore.secondsLeft).toBeCloseTo(0.001, 6);
      }
    }
  });

  it('handles times between whole seconds', () => {
    const s = timerState(ladder, 330.25);
    expect(s.step).toMatchObject({ kind: 'run', rep: 1, reps: 8 });
    expect(s.secondsLeft).toBeCloseTo(29.75, 10);
    expect(s.progress).toBeCloseTo(330.25 / 2040, 10);
  });

  it('is done at the end and stays done past it', () => {
    for (const at of [2040, 2040.5, 99999]) {
      expect(timerState(ladder, at)).toEqual({ step: null, secondsLeft: 0, next: null, index: 18, total: 18, progress: 1, done: true });
    }
    expect(timerState(ladder, 2039.999).done).toBe(false);
  });

  it('has no next step on the last one', () => {
    const s = timerState(easy, 1600);
    expect(s.step?.kind).toBe('cooldown');
    expect(s.next).toBeNull();
  });

  it('treats a negative or broken time as the start', () => {
    for (const at of [-5, NaN, -Infinity]) expect(timerState(ladder, at)).toMatchObject({ index: 0, secondsLeft: 300, progress: 0 });
  });

  it('is done straight away for a run with no steps', () => {
    expect(timerState({ blocks: [] }, 0)).toMatchObject({ done: true, total: 0, index: 0, progress: 1 });
  });
});

describe('the clock', () => {
  it('counts from the wall clock, so time passes whether or not anything ticked', () => {
    const clock = start(T0);
    expect(elapsedSec(clock, T0)).toBe(0);
    expect(elapsedSec(clock, T0 + 1500)).toBe(1.5);
    // The phone slept for ten minutes: the timer is ten minutes on.
    expect(elapsedSec(clock, T0 + sec(600))).toBe(600);
    expect(timerState(ladder, elapsedSec(clock, T0 + sec(600))).step).toMatchObject({ kind: 'walk', rep: 2 });
  });

  it('stands still while paused and carries on from the same place', () => {
    let clock = start(T0);
    clock = pause(clock, T0 + sec(100));
    expect(isPaused(clock)).toBe(true);
    expect(elapsedSec(clock, T0 + sec(100))).toBe(100);
    expect(elapsedSec(clock, T0 + sec(5000))).toBe(100);
    clock = resume(clock, T0 + sec(400));
    expect(isPaused(clock)).toBe(false);
    expect(clock.pausedTotalMs).toBe(sec(300));
    expect(elapsedSec(clock, T0 + sec(400))).toBe(100);
    expect(elapsedSec(clock, T0 + sec(460))).toBe(160);
  });

  it('adds up several pauses', () => {
    let clock = start(T0);
    clock = resume(pause(clock, T0 + sec(60)), T0 + sec(90));
    clock = resume(pause(clock, T0 + sec(200)), T0 + sec(260));
    expect(clock.pausedTotalMs).toBe(sec(90));
    expect(elapsedSec(clock, T0 + sec(300))).toBe(210);
    expect(movingSec(clock, T0 + sec(300))).toBe(210);
  });

  it('ignores a second pause and a resume that was never paused', () => {
    const paused = pause(start(T0), T0 + sec(10));
    expect(pause(paused, T0 + sec(50))).toBe(paused);
    const going = start(T0);
    expect(resume(going, T0 + sec(50))).toBe(going);
  });

  it('never goes negative when the phone clock is set back', () => {
    const clock = start(T0);
    expect(elapsedSec(clock, T0 - sec(3600))).toBe(0);
    expect(movingSec(clock, T0 - sec(3600))).toBe(0);
    expect(timerState(ladder, elapsedSec(clock, T0 - sec(3600)))).toMatchObject({ index: 0, secondsLeft: 300 });
  });

  it('does not lose or gain time when the clock is set back around a pause', () => {
    // Paused with the clock reading earlier than the start: no time has been run.
    const early = pause(start(T0), T0 - sec(50));
    expect(elapsedSec(early, T0 + sec(999))).toBe(0);
    // Resumed with the clock reading earlier than the pause: the pause counts as no time, never as negative.
    let clock = pause(start(T0), T0 + sec(100));
    clock = resume(clock, T0 + sec(40));
    expect(clock.pausedTotalMs).toBe(0);
    expect(elapsedSec(clock, T0 + sec(40))).toBe(40);
    expect(elapsedSec(clock, T0 + sec(130))).toBe(130);
  });

  it('stops at six hours and calls a run left going that long abandoned', () => {
    const clock = start(T0);
    expect(isAbandoned(clock, T0 + sec(RUN_MAX_SEC))).toBe(false);
    expect(isAbandoned(clock, T0 + sec(RUN_MAX_SEC) + 1)).toBe(true);
    expect(elapsedSec(clock, T0 + sec(RUN_MAX_SEC * 4))).toBe(RUN_MAX_SEC);
    expect(movingSec(clock, T0 + sec(RUN_MAX_SEC * 4))).toBe(RUN_MAX_SEC);
    // A paused run is waiting, not abandoned, and a pause does not count toward the limit.
    expect(isAbandoned(pause(clock, T0 + sec(60)), T0 + sec(RUN_MAX_SEC * 4))).toBe(false);
    const rested = resume(pause(clock, T0 + sec(60)), T0 + sec(RUN_MAX_SEC));
    expect(isAbandoned(rested, T0 + sec(RUN_MAX_SEC) + sec(120))).toBe(false);
  });
});

describe('skipStep', () => {
  it('jumps to the start of the next step and leaves every later step its full length', () => {
    // 100 seconds into the 5 minute warm-up.
    const at = T0 + sec(100);
    const clock = skipStep(ladder, start(T0), at);
    expect(clock.skips).toBe(1);
    expect(clock.skippedMs).toBe(sec(200));
    const s = timerState(ladder, elapsedSec(clock, at));
    expect(s.step).toMatchObject({ index: 1, kind: 'run' });
    expect(s.secondsLeft).toBe(60);
    // A minute later the run step is over and the full two minute walk begins.
    expect(timerState(ladder, elapsedSec(clock, at + sec(60)))).toMatchObject({ index: 2, secondsLeft: 120 });
  });

  it('lands exactly on the boundary from a time between seconds', () => {
    const at = T0 + 100_337;
    const clock = skipStep(ladder, start(T0), at);
    expect(elapsedSec(clock, at)).toBe(300);
    expect(timerState(ladder, elapsedSec(clock, at))).toMatchObject({ index: 1, secondsLeft: 60 });
  });

  it('does not count skipped time as time run', () => {
    const at = T0 + sec(100);
    const clock = skipStep(ladder, start(T0), at);
    expect(movingSec(clock, at)).toBe(100);
    expect(movingSec(clock, at + sec(30))).toBe(130);
    expect(elapsedSec(clock, at + sec(30))).toBe(330);
  });

  it('skips again from wherever the timer is', () => {
    let clock = skipStep(ladder, start(T0), T0 + sec(10));
    clock = skipStep(ladder, clock, T0 + sec(20));
    expect(clock.skips).toBe(2);
    // Ten seconds into the run step when it was skipped: the walk starts.
    expect(timerState(ladder, elapsedSec(clock, T0 + sec(20)))).toMatchObject({ index: 2, secondsLeft: 120 });
  });

  it('works while paused and stays paused', () => {
    let clock = pause(start(T0), T0 + sec(100));
    clock = skipStep(ladder, clock, T0 + sec(500));
    expect(isPaused(clock)).toBe(true);
    expect(timerState(ladder, elapsedSec(clock, T0 + sec(900)))).toMatchObject({ index: 1, secondsLeft: 60 });
    clock = resume(clock, T0 + sec(1000));
    expect(timerState(ladder, elapsedSec(clock, T0 + sec(1030)))).toMatchObject({ index: 1, secondsLeft: 30 });
  });

  it('ends the run when the last step is skipped, and does nothing after that', () => {
    const at = T0 + sec(1600);
    const clock = skipStep(easy, start(T0), at);
    expect(timerState(easy, elapsedSec(clock, at)).done).toBe(true);
    expect(skipStep(easy, clock, at + sec(5))).toBe(clock);
  });
});

describe('summarise', () => {
  it('counts the steps finished and the time, moving and in all', () => {
    // Through the warm-up and the first run and walk, with a 45 second pause on the way.
    let clock = start(T0);
    clock = resume(pause(clock, T0 + sec(200)), T0 + sec(245));
    const s = summarise(ladder, clock, T0 + sec(245) + sec(300));
    expect(s).toEqual({ stepsDone: 3, stepsTotal: 18, durationSec: 545, movingSec: 500, complete: false, abandoned: false });
  });

  it('is a whole run when the timer reached the end', () => {
    const s = summarise(ladder, start(T0), T0 + sec(2040));
    expect(s).toEqual({ stepsDone: 18, stepsTotal: 18, durationSec: 2040, movingSec: 2040, complete: true, abandoned: false });
  });

  it('stops counting when the last step ends, however long the phone is left', () => {
    const s = summarise(easy, start(T0), T0 + sec(1860) + sec(1200));
    expect(s).toMatchObject({ stepsDone: 3, durationSec: 1860, movingSec: 1860, complete: true, abandoned: false });
  });

  it('does not count a skipped step as done or its time as run', () => {
    // Skip the warm-up after 20 seconds, then run the first minute.
    const clock = skipStep(ladder, start(T0), T0 + sec(20));
    const s = summarise(ladder, clock, T0 + sec(80));
    expect(s).toMatchObject({ stepsDone: 1, movingSec: 80, durationSec: 80, complete: false });
    // Skipping everything finishes the run with nothing done.
    let all = start(T0);
    for (let i = 0; i < 18; i++) all = skipStep(ladder, all, T0 + sec(5));
    expect(summarise(ladder, all, T0 + sec(5))).toMatchObject({ stepsDone: 0, stepsTotal: 18, movingSec: 5, complete: true });
  });

  it('uses the time of the pause when finished while paused', () => {
    const clock = pause(start(T0), T0 + sec(400));
    expect(summarise(ladder, clock, T0 + sec(4000))).toMatchObject({ stepsDone: 2, durationSec: 400, movingSec: 400 });
  });

  it('marks a run left going past the limit as abandoned, with the planned time', () => {
    const s = summarise(ladder, start(T0), T0 + sec(RUN_MAX_SEC) + sec(60));
    expect(s).toMatchObject({ abandoned: true, complete: true, durationSec: 2040, movingSec: 2040 });
  });

  it('gives no time at all when the clock went backwards', () => {
    expect(summarise(ladder, start(T0), T0 - sec(500))).toMatchObject({ stepsDone: 0, durationSec: 0, movingSec: 0, complete: false });
  });
});

describe('isEarlyStop', () => {
  it('asks about a run under two minutes or with no step finished', () => {
    expect(EARLY_STOP_SEC).toBe(120);
    expect(isEarlyStop({ stepsDone: 0, movingSec: 250 })).toBe(true);
    expect(isEarlyStop({ stepsDone: 1, movingSec: 119 })).toBe(true);
    expect(isEarlyStop({ stepsDone: 1, movingSec: 120 })).toBe(false);
    // Four minutes into a five minute warm-up: nothing is finished yet.
    expect(isEarlyStop(summarise(ladder, start(T0), T0 + sec(240)))).toBe(true);
    expect(isEarlyStop(summarise(ladder, start(T0), T0 + sec(301)))).toBe(false);
  });
});

describe('words', () => {
  it('names every kind of step in plain words', () => {
    const labels: Record<RunStepKind, string> = {
      warmup: 'Warm-up walk',
      run: 'Run',
      walk: 'Walk',
      tempo: 'Steady',
      hard: 'Hard',
      recover: 'Easy jog',
      cooldown: 'Cool-down walk',
    };
    for (const [kind, label] of Object.entries(labels)) expect(stepLabel(kind as RunStepKind)).toBe(label);
  });

  it('has a cue for every step and for the end', () => {
    for (const kind of ['warmup', 'run', 'walk', 'tempo', 'hard', 'recover', 'cooldown'] as RunStepKind[]) {
      expect(stepCue(kind).length).toBeGreaterThan(10);
    }
    expect(stepCue(null)).toMatch(/whole run/);
  });

  it('shows the countdown by whole seconds, rounding up so it reaches 0:00 only at the end', () => {
    expect(clockText(300)).toBe('5:00');
    expect(clockText(299.2)).toBe('5:00');
    expect(clockText(95)).toBe('1:35');
    expect(clockText(0.2)).toBe('0:01');
    expect(clockText(0)).toBe('0:00');
    expect(clockText(-3)).toBe('0:00');
    expect(clockText(3725)).toBe('1:02:05');
  });

  it('writes step lengths and the outline of a run', () => {
    expect(stepLength(300)).toBe('5 min');
    expect(stepLength(90)).toBe('1.5 min');
    expect(stepLength(45)).toBe('45 sec');
    expect(runOutline(ladder)).toEqual(['Warm-up walk · 5 min', '8 × Run 1 min, Walk 2 min', 'Cool-down walk · 5 min']);
    expect(runOutline(tempo)).toEqual(['Warm-up walk · 5 min', 'Run · 6 min', 'Steady · 10 min', 'Run · 5 min', 'Cool-down walk · 5 min']);
    expect(runOutline(intervals)).toEqual(['Warm-up walk · 5 min', 'Run · 5 min', '4 × Hard 2 min, Easy jog 2 min', 'Run · 5 min', 'Cool-down walk · 5 min']);
  });
});
