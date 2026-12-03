import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { deleteAccountAndData } from '../account';
import { fromForm, toForm } from '../cardio';
import { buildRulePlan, withSchedule } from '../plan';
import { lastWeekRuns, runEntries } from '../run';
import { loadRunDraft, saveRunDraft } from '../run-draft';
import { formPace, manualRunForm, paceLabel, runMachine, saveRun, timerRunForm, withRunFeel } from '../run-log';
import { dayParts, replaceRuns, RUN_SCREEN, runKindName, runRoute, weekParts } from '../run-plan';
import { plannedMinutes } from '../run-program';
import { isEarlyStop, pause, resume, skipStep, start, summarise } from '../run-timer';
import { LocalStore } from '../store';
import type { CardioEntry, OnboardingAnswers, PlanCardio, PlanDay, RunDetail, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

// The phone's storage, kept in memory for the test (as in store.test.ts).
jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  },
});
jest.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: {} }) }));
// No backend, as in demo mode.
jest.mock('../firebase', () => ({ firebase: null, backendConfigured: false }));

// Monday 16 November 2026 is the first week of the program.
const MONDAY = new Date(2026, 10, 16, 9, 0);
const runner: RunnerProfile = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-11-16', step: 0, stepWeek: '2026-11-16' };
const answers: OnboardingAnswers = { goals: ['health'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [], runner };

const plan: WeeklyPlan = replaceRuns(buildRulePlan(withSchedule(answers), MONDAY), answers, MONDAY, []).plan;
const runOf = (d: PlanDay): PlanCardio | undefined => (d.cardio ?? []).find((c) => c.run);
/** A run day from the plan: one that is only the run, or a lifting day with the run after the lifts. */
const pick = (lifts: boolean): { day: PlanDay; planned: PlanCardio } => {
  const runDay = plan.days.find((d) => runOf(d) && d.exercises.length === 0);
  const planned = runDay && runOf(runDay);
  const liftDay = plan.days.find((d) => d.exercises.length > 0);
  if (!runDay || !planned?.run || !liftDay) throw new Error('the plan has no run day');
  return { day: lifts ? { ...liftDay, cardio: [planned] } : runDay, planned };
};
/** When on that plan day the run was finished. */
const at = (day: PlanDay, hour = 18) => new Date(2026, 10, 16 + day.dayOfWeek, hour, 0);

const store = new LocalStore();
const T0 = Date.UTC(2026, 10, 18, 15, 0, 0);
const sec = (n: number) => n * 1000;
const entryOf = (form: Parameters<typeof fromForm>[0]): CardioEntry => {
  const res = fromForm(form);
  if ('error' in res) throw new Error(res.error);
  return res.entry;
};

beforeEach(() => kept.clear());

describe('where a run is started', () => {
  it('is the run screen', () => {
    expect(RUN_SCREEN).toBe('/run');
    expect(runRoute('day-2', 's1')).toEqual({ pathname: '/run', params: { day: 'day-2', session: 's1' } });
  });
});

describe('a guided run', () => {
  it('is saved with what the timer measured, ticks the run off, and counts for next week with its effort', async () => {
    const { day, planned } = pick(false);
    const run = planned.run!;
    // The whole run on the timer, with a 30 second pause at a road crossing.
    let clock = start(T0);
    clock = resume(pause(clock, T0 + sec(600)), T0 + sec(630));
    const summary = summarise(run, clock, T0 + sec(630) + sec(1440));
    expect(summary).toEqual({ stepsDone: 18, stepsTotal: 18, durationSec: 2070, movingSec: 2040, complete: true, abandoned: false });
    expect(isEarlyStop(summary)).toBe(false);

    let form = timerRunForm(run, 'outdoor', summary);
    expect(summary.durationSec).toBe(2070);
    // The time logged is the time moving: the pause is left out.
    expect(form.time).toBe('34');
    form = { ...form, values: { distance: '2.3' } };
    form = withRunFeel(form, { effort: 'right' });
    form = withRunFeel(form, { notes: 'Legs felt good after the third one.' });
    expect(paceLabel(formPace(form)!)).toBe('14:47 min/mi');

    expect(dayParts(day, await store.listSessions(), at(day), plan).run).toBe(false);
    const saved = await saveRun(store, { entry: entryOf(form), day, base: null, forUser: store.userId, sessionId: 'run-1', now: at(day) });

    const sessions = await store.listSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toEqual(saved);
    expect(sessions[0]).toMatchObject({ id: 'run-1', userId: 'local', loggedBy: 'local', planDayId: day.id, title: day.title, sets: [] });
    expect(sessions[0].finishedAt).toBe(at(day).toISOString());
    expect(sessions[0].startedAt).toBe(new Date(at(day).getTime() - sec(2040)).toISOString());
    expect(sessions[0].cardio).toEqual([
      {
        machine: 'outdoor',
        durationSec: 2040,
        distance: 2.3,
        run: {
          kind: 'run_walk',
          source: 'timer',
          effort: 'right',
          notes: 'Legs felt good after the third one.',
          plannedMinutes: plannedMinutes(run),
          // The running in it, walk breaks left out: what the week's running is added up from.
          plannedRunMinutes: 8,
          stepsDone: 18,
          stepsTotal: 18,
          movingSec: 2040,
        },
      },
    ]);

    expect(dayParts(day, sessions, at(day), plan)).toMatchObject({ lifts: null, run: true });
    const week = lastWeekRuns(sessions, plan, '2026-11-16', new Date(2026, 10, 23, 9, 0));
    expect(week).toMatchObject({ planned: 3, completed: 1, efforts: ['right'], longRunHard: false, weeksSinceLastRun: 0 });
    expect(runEntries(sessions)[0]).toMatchObject({ sessionId: 'run-1', kind: 'run_walk', source: 'timer', effort: 'right', distanceMi: 2.3 });
    expect(runEntries(sessions)[0].paceSecPerMi).toBeCloseTo(2040 / 2.3, 6);
  });

  it('joins the strength workout saved just before it instead of making a second workout', async () => {
    const { day, planned } = pick(true);
    const lifts: WorkoutSession = {
      id: 'lift-1',
      userId: 'local',
      loggedBy: 'local',
      planDayId: day.id,
      title: day.title,
      startedAt: at(day, 17).toISOString(),
      finishedAt: at(day, 18).toISOString(),
      sets: [{ exercise: day.exercises[0].name, setIndex: 0, weightLb: 20, reps: 10, effort: 'right' }],
    };
    await store.saveSession(lifts);
    // This day (the lifts with the run after them) is the whole plan for this test.
    const plan = { days: [day] };
    expect(dayParts(day, await store.listSessions(), at(day), plan)).toMatchObject({ lifts: true, run: false });

    const summary = summarise(planned.run!, start(T0), T0 + sec(2040));
    const form = withRunFeel(timerRunForm(planned.run!, 'outdoor', summary), { effort: 'hard' });
    await saveRun(store, { entry: entryOf(form), day, base: lifts, forUser: store.userId, sessionId: 'unused', now: at(day, 19) });

    const sessions = await store.listSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: 'lift-1', title: day.title, startedAt: lifts.startedAt, finishedAt: lifts.finishedAt, sets: lifts.sets });
    expect(sessions[0].cardio).toHaveLength(1);
    expect(sessions[0].cardio?.[0].run).toMatchObject({ source: 'timer', effort: 'hard', stepsDone: 18 });
    expect(dayParts(day, sessions, at(day), plan)).toMatchObject({ lifts: true, run: true });
    expect(lastWeekRuns(sessions, plan, '2026-11-16', new Date(2026, 10, 23, 9, 0))).toMatchObject({ completed: 1, efforts: ['hard'] });
  });

  it('asks about a run stopped very early, and logs it as far as it got when saved anyway', async () => {
    const { day, planned } = pick(false);
    const run = planned.run!;
    // Ninety seconds into the warm-up walk.
    const stopped = summarise(run, start(T0), T0 + sec(90));
    expect(stopped).toMatchObject({ stepsDone: 0, stepsTotal: 18, movingSec: 90, complete: false });
    expect(isEarlyStop(stopped)).toBe(true);
    // Skipping ahead does not get round it: skipped steps are not done.
    const skipped = summarise(run, skipStep(run, start(T0), T0 + sec(10)), T0 + sec(30));
    expect(skipped).toMatchObject({ stepsDone: 0, movingSec: 30 });
    expect(isEarlyStop(skipped)).toBe(true);

    // Discarded: nothing is saved and the run is still to do.
    expect(await store.listSessions()).toEqual([]);
    expect(dayParts(day, [], at(day), plan).run).toBe(false);

    // Saved anyway: the entry says how little was done, and the day's run is ticked off.
    await saveRun(store, { entry: entryOf(timerRunForm(run, 'outdoor', stopped)), day, base: null, forUser: store.userId, sessionId: 'run-2', now: at(day) });
    const sessions = await store.listSessions();
    expect(sessions[0].cardio?.[0]).toMatchObject({ durationSec: 90, run: { source: 'timer', stepsDone: 0, stepsTotal: 18, movingSec: 90 } });
    expect(sessions[0].cardio?.[0].run).not.toHaveProperty('effort');
    // 90 seconds is a start, not the run: it is not ticked off, not missing either, and the program does not count it.
    expect(dayParts(day, sessions, at(day), plan)).toMatchObject({ run: false, runStatus: 'started' });
    expect(weekParts(plan, sessions, at(day))).toMatchObject({ done: 0, started: 1 });
    expect(lastWeekRuns(sessions, plan, '2026-11-16', new Date(2026, 10, 23, 9, 0)).completed).toBe(0);
  });

  it('cannot be saved with no time on it', () => {
    const { planned } = pick(false);
    const nothing = summarise(planned.run!, start(T0), T0);
    expect(fromForm(timerRunForm(planned.run!, 'outdoor', nothing))).toHaveProperty('error');
  });
});

describe('a run typed in by hand', () => {
  it('starts from the plan and is saved as that kind of run', async () => {
    const { day, planned } = pick(false);
    const form = manualRunForm(planned, 'treadmill');
    expect(form).toMatchObject({ machine: 'treadmill', time: String(planned.minutes), run: { kind: 'run_walk', source: 'manual', plannedMinutes: planned.minutes } });
    await saveRun(store, { entry: entryOf(withRunFeel(form, { effort: 'easy' })), day, base: null, forUser: store.userId, sessionId: 'run-3', now: at(day) });
    const sessions = await store.listSessions();
    expect(sessions[0].cardio?.[0]).toMatchObject({ machine: 'treadmill', durationSec: planned.minutes * 60, run: { kind: 'run_walk', source: 'manual', effort: 'easy' } });
    expect(dayParts(day, sessions, at(day), plan).run).toBe(true);
  });

  it('is a free run when nothing was planned, in a workout of its own', async () => {
    const form = manualRunForm(null, 'outdoor');
    expect(form).toEqual({ machine: 'outdoor', time: '', values: {}, run: { kind: 'free', source: 'manual' } });
    expect(fromForm(form)).toHaveProperty('error');
    const now = new Date(2026, 10, 17, 7, 30);
    await saveRun(store, { entry: entryOf({ ...form, time: '25', values: { distance: '2.5' } }), day: null, base: null, forUser: store.userId, sessionId: 'run-4', now });
    const [s] = await store.listSessions();
    expect(s).toMatchObject({ planDayId: null, title: 'Walk or run outside', sets: [] });
    expect(s.cardio?.[0]).toEqual({ machine: 'outdoor', durationSec: 1500, distance: 2.5, run: { kind: 'free', source: 'manual' } });
    expect(lastWeekRuns([s], plan, '2026-11-16', new Date(2026, 10, 23, 9, 0)).completed).toBe(1);
  });

  it('logs for a group mate under their id, marked as logged by this phone', async () => {
    const { day, planned } = pick(false);
    const saved = await saveRun(store, { entry: entryOf(manualRunForm(planned, 'outdoor')), day, base: null, forUser: 'sam', sessionId: 'run-5', now: at(day) });
    expect(saved).toMatchObject({ userId: 'sam', loggedBy: 'local' });
  });
});

describe('small helpers', () => {
  it('works out pace from what is typed, only when there is a time and a distance', () => {
    expect(formPace({ time: '30', values: { distance: '3' } })).toBe(600);
    expect(formPace({ time: '31:30', values: { distance: '3' } })).toBe(630);
    expect(formPace({ time: '30', values: {} })).toBeNull();
    expect(formPace({ time: '30', values: { distance: '0' } })).toBeNull();
    expect(formPace({ time: '', values: { distance: '3' } })).toBeNull();
    expect(formPace({ time: '30', values: { distance: 'abc' } })).toBeNull();
    expect(paceLabel(600)).toBe('10:00 min/mi');
    expect(paceLabel(632.4)).toBe('10:32 min/mi');
    expect(paceLabel(659.6)).toBe('11:00 min/mi');
  });

  it('logs runs outside unless told treadmill', () => {
    expect(runMachine('treadmill')).toBe('treadmill');
    expect(runMachine('outdoor')).toBe('outdoor');
    expect(runMachine('bike')).toBe('outdoor');
    expect(runMachine(undefined)).toBe('outdoor');
  });

  it('names every kind of run', () => {
    expect(runKindName('free')).toBe('Run');
    expect(runKindName('long')).toBe('Long run');
    expect(runKindName('run_walk')).toBe('Run and walk');
  });
});

describe('editing a logged run', () => {
  const detail: RunDetail = {
    kind: 'long',
    source: 'gps',
    effort: 'right',
    notes: 'Cold start, good finish.',
    plannedMinutes: 40,
    stepsDone: 3,
    stepsTotal: 3,
    movingSec: 2300,
    splits: [
      { mi: 1, sec: 610 },
      { mi: 2, sec: 600 },
    ],
  };
  const logged: CardioEntry = { machine: 'outdoor', durationSec: 2400, distance: 3.9, avgHeartRate: 150, run: detail };

  it('changes the effort and the notes and keeps everything the editor does not show', () => {
    let form = toForm(logged);
    form = withRunFeel(form, { effort: 'hard' });
    form = withRunFeel(form, { notes: 'Windy on the way back.' });
    expect(entryOf(form)).toEqual({ ...logged, run: { ...detail, effort: 'hard', notes: 'Windy on the way back.' } });
    // The run it came from is not changed in place.
    expect(logged.run).toBe(detail);
    expect(detail.effort).toBe('right');
  });

  it('leaves a run exactly as it was when nothing is touched', () => {
    expect(entryOf(toForm(logged))).toEqual(logged);
  });

  it('changes one of the two without touching the other', () => {
    expect(entryOf(withRunFeel(toForm(logged), { notes: 'New note' })).run).toEqual({ ...detail, notes: 'New note' });
    expect(entryOf(withRunFeel(toForm(logged), { effort: 'easy' })).run).toEqual({ ...detail, effort: 'easy' });
  });

  it('clears the effort and the notes, and the saved run drops them', async () => {
    const form = withRunFeel(withRunFeel(toForm(logged), { effort: null }), { notes: '' });
    const session: WorkoutSession = { id: 's1', userId: 'local', loggedBy: 'local', planDayId: null, title: 'Long run', startedAt: '2026-11-21T09:00:00.000Z', finishedAt: '2026-11-21T09:40:00.000Z', sets: [], cardio: [entryOf(form)] };
    await store.updateSession(session);
    const run = (await store.listSessions())[0].cardio?.[0].run;
    expect(run).toEqual({ kind: 'long', source: 'gps', plannedMinutes: 40, stepsDone: 3, stepsTotal: 3, movingSec: 2300, splits: detail.splits });
  });

  it('caps notes at 500 characters', () => {
    expect(withRunFeel(toForm(logged), { notes: 'x'.repeat(700) }).run?.notes).toHaveLength(500);
  });

  it('does nothing to cardio that is not a run', () => {
    const walk = toForm({ machine: 'treadmill', durationSec: 600 });
    expect(withRunFeel(walk, { effort: 'easy', notes: 'hi' })).toBe(walk);
  });
});

describe('a run on the timer and account deletion', () => {
  it('is wiped from the phone with everything else', async () => {
    const { day, planned } = pick(false);
    const now = Date.now();
    saveRunDraft('local', 'local', { v: 1, planDayId: day.id, run: planned.run!, clock: start(now - 60_000), machine: 'outdoor', baseSessionId: null, savedAt: new Date(now - 60_000).toISOString() });
    expect(loadRunDraft('local', 'local', day.id, now)).not.toBeNull();
    await deleteAccountAndData(store);
    expect(kept.size).toBe(0);
    expect(loadRunDraft('local', 'local', day.id, now)).toBeNull();
  });
});
