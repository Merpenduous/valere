import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { allDayLogs, dayLogsFor, flowFor, keepMine, mineFor, newLog, saveDayLog } from '../day-log';
import { deletePlan, deleteWorkout, plannedRunUnderWay, unfinishedLine } from '../delete-plan';
import { loadExtraDays, setExtraDay } from '../extra-day';
import { loadNote, waitingToday } from '../gym-plan-note';
import { hasWorkouts, RUNS_ONLY_NOTE, workoutsOf } from '../keep-plan';
import { missedDay } from '../missed';
import { buildRulePlan, scheduleFor } from '../plan';
import { saveRunDraft } from '../run-draft';
import { ensureRunWeek, hasRun, runsOf } from '../run-plan';
import { planRunWeek } from '../run-program';
import { OPEN_RUN, OPEN_RUN_ID, start } from '../run-timer';
import { defaultRunnerForm, newRunnerProfile, runnerPlan, stopRunner } from '../runner-setup';
import { dateKey } from '../sleep';
import { LocalStore } from '../store';
import { todayView } from '../today';
import { notePlan } from '../today-data';
import type { OnboardingAnswers, PlanExercise, WeeklyPlan, WorkoutSession } from '../types';
import { loadDraft } from '../workout-draft';
import { toggleSet } from '../workout-flow';
import { weekCount } from '../you';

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
jest.mock('../firebase', () => ({ firebase: null, backendConfigured: false }));

// Wednesday 18 November 2026, a workout day.
const NOW = new Date(2026, 10, 18, 9, 0);
const lifter: OnboardingAnswers = { goals: ['strength'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [], trainingDays: [0, 2, 4] };
const runner = newRunnerProfile(defaultRunnerForm(lifter), NOW, lifter);
const running: OnboardingAnswers = { ...lifter, runner };
const loadFor = (e: PlanExercise) => ({ weightLb: e.startWeightLb, reps: e.reps });
const monday: WorkoutSession = {
  id: 'mon', userId: 'local', loggedBy: 'local', planDayId: 'day-0', title: 'Full body A',
  startedAt: new Date(2026, 10, 16, 9).toISOString(), finishedAt: new Date(2026, 10, 16, 10).toISOString(),
  sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10 }],
} as WorkoutSession;

let store: LocalStore;
/** Someone set up a fortnight ago. */
async function setUp(answers: OnboardingAnswers): Promise<WeeklyPlan> {
  const base = buildRulePlan(answers, new Date(2026, 10, 2, 9));
  const plan = answers.runner ? runnerPlan(base, answers, NOW, [monday]) : base;
  await store.saveProfile('Sam', answers);
  await store.savePlan(plan);
  await store.saveSession(monday);
  return (await store.getPlan())!;
}
const saved = async () => ({ plan: await store.getPlan(), answers: (await store.getProfile())!.answers!, sessions: await store.listSessions() });

/** Ticks the first set of a day, the way Today does. */
function tick(plan: WeeklyPlan, dayId: string, at = NOW) {
  const day = plan.days.find((d) => d.id === dayId)!;
  const mine = mineFor(day, 'local', [], at, loadFor);
  return keepMine(day, 'local', mine, toggleSet(mine.flow, 0), at, () => 'draft-1');
}

beforeEach(() => {
  kept.clear();
  store = new LocalStore();
});

describe('deleting one workout', () => {
  it('takes that one off, leaves the others move for move, and the workout days follow', async () => {
    const plan = await setUp(lifter);
    await deleteWorkout(store, plan, 'day-2', NOW);
    const now = await saved();
    expect(now.plan!.days).toEqual([plan.days[0], plan.days[2]]);
    expect(now.plan!.rationale).toMatch(/^2 full-body days/);
    expect(now.answers).toEqual({ ...lifter, daysPerWeek: 2, trainingDays: [0, 4] });
    expect(now.sessions).toEqual([monday]);
    expect(weekCount(now.plan, now.sessions, NOW)).toEqual({ done: 1, planned: 2 });
    // Wednesday is a rest day now, for Today and for the gym reminder.
    expect(todayView({ plan: now.plan!, sessions: now.sessions, now: NOW }).pages[0].day).toBeNull();
    expect(waitingToday(loadNote('local'), [], NOW)).toBe('rest');
  });

  it('keeps when the plan began, so another missed workout is still offered', async () => {
    const plan = await setUp(lifter);
    await store.deleteSession('mon');
    const next = await deleteWorkout(store, plan, 'day-4', NOW);
    expect(next.startedOn).toBe(plan.startedOn);
    expect(missedDay({ plan: next, sessions: [], now: NOW })?.id).toBe('day-0');
  });

  it('says one day in the singular, and still asks for a whole week next time', async () => {
    const plan = await setUp(lifter);
    const two = await deleteWorkout(store, plan, 'day-0', NOW);
    const one = await deleteWorkout(store, two, 'day-2', NOW);
    expect(one.rationale).toMatch(/^1 full-body day, /);
    const { answers } = await saved();
    expect(answers).toMatchObject({ daysPerWeek: 2, trainingDays: [4] });
    expect(scheduleFor(answers)).toHaveLength(2);
    await expect(deleteWorkout(store, one, 'day-4', NOW)).rejects.toThrow('only workout');
    expect((await saved()).plan!.days).toHaveLength(1);
  });

  it('leaves a runner every run, also the one on the same day', async () => {
    const plan = await setUp(running);
    const runs = runsOf(plan).length;
    expect(runs).toBeGreaterThan(0);
    for (const id of ['day-0', 'day-2', 'day-4']) {
      const next = await deleteWorkout(store, plan, id, NOW);
      expect(workoutsOf(next).map((d) => d.id)).not.toContain(id);
      expect(workoutsOf(next)).toHaveLength(2);
      expect(runsOf(next)).toHaveLength(runs);
      await store.savePlan(plan);
    }
    expect((await saved()).answers.runner).toEqual(runner);
  });

  it('saves sets that were ticked and not finished, for you and for whoever you logged for', async () => {
    const plan = await setUp(lifter);
    const mine = tick(plan, 'day-2');
    const log = newLog(plan.days[1], 'mia', 'Mia', NOW, () => 'mia-1');
    saveDayLog('local', { ...log, flow: toggleSet(flowFor(mine.flow, loadFor), 0), unsaved: true });
    const later = new Date(NOW.getTime() + 60_000);
    expect(unfinishedLine([plan.days[1]], 'local', [monday], later)).toBe('1 set, 1 set for Mia');
    expect(unfinishedLine([plan.days[0]], 'local', [monday], later)).toBeNull();
    await deleteWorkout(store, plan, 'day-2', later);
    const { sessions } = await saved();
    expect(sessions.map((s) => [s.id, s.userId, s.planDayId, s.title, s.sets.length])).toEqual([
      ['mon', 'local', 'day-0', 'Full body A', 1],
      ['draft-1', 'local', 'day-2', 'Full body B', 1],
      ['mia-1', 'mia', null, 'Full body B', 1],
    ]);
    expect(loadDraft('local', 'local', plan.days[1], later.getTime())).toBeNull();
    expect(dayLogsFor(allDayLogs('local'), 'day-2', dateKey(later)).filter((l) => l.unsaved)).toEqual([]);
  });

  it('deletes nothing when what was ticked can’t be saved', async () => {
    const plan = await setUp(lifter);
    tick(plan, 'day-2');
    store.saveSession = async () => {
      throw new Error('offline');
    };
    await expect(deleteWorkout(store, plan, 'day-2', NOW)).rejects.toThrow('nothing was deleted');
    expect((await saved()).plan).toEqual(plan);
    expect(loadDraft('local', 'local', plan.days[1], NOW.getTime())).not.toBeNull();
  });

  it('deletes nothing when the plan was changed on another phone meanwhile', async () => {
    const plan = await setUp(lifter);
    const other = { ...plan, days: plan.days.slice(0, 2) };
    await store.savePlan(other);
    await expect(deleteWorkout(store, plan, 'day-0', NOW)).rejects.toThrow('has changed');
    await expect(deletePlan(store, plan, false, NOW)).rejects.toThrow('has changed');
    expect((await saved()).plan).toEqual(other);
  });

  it('puts the workout days back when the plan can’t be saved', async () => {
    const plan = await setUp(lifter);
    store.savePlan = async () => {
      throw new Error('offline');
    };
    await expect(deleteWorkout(store, plan, 'day-0', NOW)).rejects.toThrow('offline');
    expect((await saved()).answers).toEqual(lifter);
  });

  it('comes off a day it was put on by hand', async () => {
    const plan = await setUp(lifter);
    setExtraDay('local', '2026-11-19', 'day-4', setExtraDay('local', '2026-11-21', 'day-0', []));
    await deleteWorkout(store, plan, 'day-4', NOW);
    expect(loadExtraDays('local', '2026-11-18')).toEqual([{ date: '2026-11-21', dayId: 'day-0' }]);
  });
});

describe('deleting the plan', () => {
  it('leaves no plan, every workout logged, and the answers for next time', async () => {
    const plan = await setUp(lifter);
    notePlan('local', plan, [monday], NOW);
    expect(waitingToday(loadNote('local'), [], NOW)).toMatchObject({ title: 'Full body B' });
    await deletePlan(store, plan, false, NOW);
    const now = await saved();
    expect(now).toEqual({ plan: null, answers: lifter, sessions: [monday] });
    expect(kept.has('valere.plan')).toBe(false);
    // The gym reminder has no workout to nag about.
    expect(waitingToday(loadNote('local'), [], NOW)).toBe('rest');
    expect(weekCount(null, now.sessions, NOW)).toEqual({ done: 1, planned: 0 });
  });

  it('stops the running plan with it, and a new week finds nothing to do', async () => {
    const plan = await setUp(running);
    await deletePlan(store, plan, false, NOW);
    expect(await saved()).toMatchObject({ plan: null, answers: { runner: null } });
    expect((await ensureRunWeek(store, new Date(2026, 10, 23, 9))).changed).toBe(false);
  });

  it('can keep the runs, which go on by themselves the week after', async () => {
    const plan = await setUp(running);
    await deletePlan(store, plan, true, NOW);
    const { plan: left, answers } = await saved();
    expect(answers.runner).toEqual(runner);
    expect(hasWorkouts(left)).toBe(false);
    expect(left).toMatchObject({ rationale: RUNS_ONLY_NOTE, startedOn: NOW.toISOString() });
    expect(left!.days.length).toBeGreaterThan(0);
    expect(left!.days.every(hasRun)).toBe(true);
    const week = await ensureRunWeek(store, new Date(2026, 10, 23, 9));
    expect(week.changed).toBe(true);
    expect(runsOf(week.plan!)).toHaveLength(runner.runsPerWeek);
    expect(week.plan!.rationale).toBe(RUNS_ONLY_NOTE);
    // Stopping them later leaves no plan, not an empty one.
    await stopRunner(store, { profile: (await store.getProfile())!, plan: week.plan });
    expect((await saved()).plan).toBeNull();
  });

  it('puts the running plan back when the plan can’t be deleted', async () => {
    const plan = await setUp(running);
    store.deletePlan = async () => {
      throw new Error('offline');
    };
    await expect(deletePlan(store, plan, false, NOW)).rejects.toThrow('offline');
    expect((await saved()).answers.runner).toEqual(runner);
    expect((await saved()).plan).toEqual(plan);
  });

  it('saves what was ticked today first', async () => {
    const plan = await setUp(lifter);
    tick(plan, 'day-2');
    await deletePlan(store, plan, false, new Date(NOW.getTime() + 5 * 60_000));
    const { plan: gone, sessions } = await saved();
    expect(gone).toBeNull();
    expect(sessions.map((s) => s.title)).toEqual(['Full body A', 'Full body B']);
  });

  it('waits for a planned run that is under way, not for one with no plan behind it', async () => {
    const plan = await setUp(running);
    const now = Date.now();
    const draft = { v: 1 as const, planDayId: 'day-1', run: planRunWeek(runner, running, NOW).runs[0], clock: start(now), machine: 'outdoor' as const, baseSessionId: null, savedAt: new Date(now).toISOString() };
    saveRunDraft('local', 'local', draft);
    expect(plannedRunUnderWay('local')).toBe(true);
    await expect(deletePlan(store, plan, true, NOW)).rejects.toThrow('run under way');
    expect((await saved()).plan).toEqual(plan);
    saveRunDraft('local', 'local', { ...draft, planDayId: OPEN_RUN_ID, run: OPEN_RUN });
    expect(plannedRunUnderWay('local')).toBe(false);
  });
});
