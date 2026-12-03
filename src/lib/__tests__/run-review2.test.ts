// Tests for the second review of the runner module. Each block is one finding
// from that review, reproduced first and then fixed. Where a finding is about
// what someone sees after a tap, the test goes through the real on-device
// store and the same functions the screens call.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { fromForm } from '../cardio';
import { parseImport, withRestoredRunner } from '../data-transfer';
import { buildRulePlan, DAY_NAMES, mondayOf, todaysDay } from '../plan';
import { generatePlan } from '../plan-service';
import { cleanPlanRun, cleanRunnerProfile, lastWeekRuns, matchWeekRuns, restoredRunnerProfile, runEntries, standsFor, weekRuns } from '../run';
import { manualRunForm, manualRunStart, runWhenChoices, saveRun, timerRunForm, withRunFeel } from '../run-log';
import {
  dayParts,
  ensureRunWeek,
  hasRun,
  placementNote,
  replaceRuns,
  runsOf,
  runWeekNote,
  weekDone,
  weekParts,
  withBlackouts,
  withLiftDays,
} from '../run-plan';
import { nextPlannedRun, runWeekStatus, runWeekStatusLine } from '../run-progress';
import {
  advanceKind,
  advanceRunner,
  HALF_PLAN,
  goalAvailable,
  isHardRun,
  isQualityRun,
  type LastWeekRuns,
  longMinutes,
  placeRuns,
  planRunWeek,
  programWeeks,
  type RunModifiers,
  RUN_WALK_STAGES,
  runLabel,
  runningMinutes,
  trainingMinutes,
  weekRunningMinutes,
} from '../run-program';
import { start, summarise, totalSeconds } from '../run-timer';
import { editRunnerProfile, formFromRunner, newRunnerProfile, restoreRunner, type RunnerForm, runnerSuggestion, runnerSummary, runnerWeekLabel, saveRunner } from '../runner-setup';
import { LocalStore } from '../store';
import type { CardioEntry, Effort, OnboardingAnswers, PlanDay, PlanRun, Profile, RunAbility, RunGoal, RunKind, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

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
// No backend, as in demo mode: plans come from the built-in rules.
jest.mock('../firebase', () => ({ firebase: null, backendConfigured: false }));

// Monday 2 March 2026.
const MON = '2026-03-02';
const START = '2026-01-05';
const adult: RunModifiers = { birthYear: 1990, limitations: [] };

/** A moment on weekday `dow` (0 = Monday) of the week starting `monday`, `weeks` weeks on. */
function at(dow: number, hour = 9, monday = MON, weeks = 0): Date {
  const [y, m, d] = monday.split('-').map(Number);
  return new Date(y, m - 1, d + dow + 7 * weeks, hour, 0, 0);
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const lifter: OnboardingAnswers = { goals: ['strength'], experience: 'new', birthYear: 1990, daysPerWeek: 2, trainingDays: [2, 4], minutes: 45, equipment: 'gym', limitations: [] };
const form10k: RunnerForm = { goal: '10k', ability: 'run_30min', runsPerWeek: 3, longRunDay: 0, raceDate: '', surface: 'outdoor' };
const never = async (): Promise<WeeklyPlan> => {
  throw new Error('not needed');
};

const runDays = (plan: Pick<WeeklyPlan, 'days'>) => plan.days.filter(hasRun);
const where = (plan: Pick<WeeklyPlan, 'days'>) => runDays(plan).map((d) => `${DAY_NAMES[d.dayOfWeek].slice(0, 3)} ${d.cardio!.find((c) => c.run)!.run!.kind}`);
const dayOfKind = (plan: Pick<WeeklyPlan, 'days'>, kind: RunKind) => runDays(plan).filter((d) => d.cardio!.some((c) => c.run?.kind === kind));
const long = (runs: PlanRun[]) => longMinutes(runs);

function entryOf(form: Parameters<typeof fromForm>[0]): CardioEntry {
  const res = fromForm(form);
  if ('error' in res) throw new Error(res.error);
  return res.entry;
}

/** The entry a guided run leaves when `share` of it was run on the timer. */
function guided(run: PlanRun, share = 1, effort: Effort = 'right'): CardioEntry {
  const t = 1_000_000;
  const summary = summarise(run, start(t), t + Math.round(totalSeconds(run) * share) * 1000);
  return entryOf(withRunFeel(timerRunForm(run, 'outdoor', summary), { effort }));
}

let ids = 0;
/** A finished run, logged for `when`. `kind` 'free' is a run that was not on the plan. */
function ranOn(when: Date, kind: RunKind | 'free', minutes: number, over: { planDayId?: string | null; effort?: Effort; source?: 'manual' | 'timer' } = {}): WorkoutSession {
  const startedAt = when.toISOString();
  return {
    id: `r${ids++}`,
    userId: 'local',
    loggedBy: 'local',
    planDayId: over.planDayId ?? null,
    title: 'Run',
    startedAt,
    finishedAt: startedAt,
    sets: [],
    cardio: [{ machine: 'outdoor', durationSec: minutes * 60, run: { kind, source: over.source ?? 'manual', effort: over.effort ?? 'right' } }],
  };
}

const good = (n: number, over: Partial<LastWeekRuns> = {}): LastWeekRuns => ({ planned: n, completed: n, efforts: Array.from({ length: n }, () => 'right' as Effort), longRunHard: false, weeksSinceLastRun: 0, easyWeeks: 0, ...over });
const offWeek = (idle: number): LastWeekRuns => ({ planned: 3, completed: 0, efforts: [], longRunHard: false, weeksSinceLastRun: idle, easyWeeks: 0 });

function runner(over: Partial<RunnerProfile> = {}): RunnerProfile {
  return { goal: '10k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', startedOn: START, step: 0, stepWeek: START, slow: false, quality: 'all', ...over };
}

/** Live a program week by week doing every run, and hand back each week's profile and runs. */
function live(first: RunnerProfile, weeks: number, mods: RunModifiers = adult): { p: RunnerProfile; runs: PlanRun[]; phase: string; date: Date }[] {
  const out: { p: RunnerProfile; runs: PlanRun[]; phase: string; date: Date }[] = [];
  let p = first;
  const from = first.stepWeek;
  for (let w = 0; w < weeks; w++) {
    const date = at(0, 12, from, w);
    if (w > 0) {
      const was = out[w - 1].runs;
      // The longest run of the last three weeks, as the log would give it.
      const recent = Math.max(...out.slice(-3).flatMap((x) => x.runs.map(runningMinutes)));
      p = advanceRunner(p, good(was.length, { longestRecentMin: recent }), date, mods);
    }
    const wk = planRunWeek(p, mods, date);
    out.push({ p, runs: wk.runs, phase: wk.phase, date });
  }
  return out;
}

// ---------- The store, set up like the reviewer's repro ----------

let store: LocalStore;
const load = async () => ({ profile: (await store.getProfile()) as Profile, plan: (await store.getPlan()) as WeeklyPlan, sessions: await store.listSessions() });

/** A 10K runner in week 7 (tempo and long run), lifts Wednesday and Friday, long-run day Monday. Monday morning. */
async function seedWeek7(over: Partial<RunnerForm> = {}): Promise<void> {
  await store.saveProfile('Ada', lifter);
  await store.savePlan(buildRulePlan(lifter, at(0, 7)));
  await saveRunner(store, await load(), { ...form10k, ...over }, at(0, 7), never);
  const p = await load();
  const answers: OnboardingAnswers = { ...p.profile.answers!, runner: { ...p.profile.answers!.runner!, step: 6, startedOn: '2026-01-19' } };
  await store.saveProfile('Ada', answers);
  await store.savePlan({ ...replaceRuns(p.plan, answers, at(0, 7), []).plan, weekStart: MON });
}

/** Do the run of this kind on the guided timer, on weekday `dow`. */
async function doRun(kind: RunKind, dow: number, share = 1): Promise<WorkoutSession> {
  const { plan } = await load();
  const day = dayOfKind(plan, kind)[0];
  const run = day.cardio!.find((c) => c.run)!.run!;
  const began = at(dow, 17);
  return saveRun(store, { entry: guided(run, share), day, base: null, forUser: 'local', sessionId: `s${ids++}`, now: at(dow, 19), startedAt: began });
}

beforeEach(() => {
  kept.clear();
  store = new LocalStore();
});

// ---------- 1 ----------

describe('finding 1: placing the runs again part-way through the week keeps the runs already done', () => {
  it('this is the week the reviewer described', async () => {
    await seedWeek7();
    const { plan } = await load();
    expect(where(plan)).toEqual(['Mon long', 'Wed tempo', 'Sat easy']);
    expect(runLabel(dayOfKind(plan, 'long')[0].cardio![0].run!)).toBe('Long run 49 min');
    expect(standsFor('long', 'easy')).toBe(false);
  });

  it('blacking out Monday on the Plan tab the day after the long run leaves the long run done on Monday', async () => {
    await seedWeek7();
    await doRun('long', 0);
    let now = await load();
    expect(weekParts(now.plan, now.sessions, at(0, 20))).toMatchObject({ done: 1, total: 5 });

    // Tuesday: long-press Monday. Exactly what the Plan tab does.
    const edit = withBlackouts(now.plan, now.profile.answers!, [0], at(1), now.sessions);
    await store.saveProfile('Ada', edit.answers);
    if (edit.plan) await store.savePlan(edit.plan);
    now = await load();

    expect(where(now.plan)).toEqual(['Mon long', 'Wed tempo', 'Sat easy']);
    // Still ticked, and the week's tally has not gone back to nothing.
    const monday = dayOfKind(now.plan, 'long')[0];
    expect(dayParts(monday, now.sessions, at(1), now.plan)).toMatchObject({ run: true, runStatus: 'done' });
    expect(weekParts(now.plan, now.sessions, at(1))).toMatchObject({ done: 1, total: 5 });
    expect(runWeekStatus(now.plan, now.sessions, at(1))).toEqual({ done: 1, planned: 3, started: 0 });
    // The long run is on the plan once, and Today does not offer a hard run the day after it.
    expect(runsOf(now.plan).filter((r) => r.kind === 'long')).toHaveLength(1);
    expect(runDays(now.plan).filter((d) => d.dayOfWeek === 1)).toEqual([]);
    expect(todaysDay(now.plan, at(1))?.isToday).toBe(false);
    expect(nextPlannedRun(now.plan, now.sessions, at(1))?.day.dayOfWeek).toBe(2);
  });

  it('the runs still to do leave the blacked-out day, and the done one does not move', async () => {
    await seedWeek7();
    await doRun('long', 0);
    const now = await load();
    // Wednesday is blacked out on Tuesday: the tempo run has to move, the long run stays.
    const edit = withBlackouts(now.plan, now.profile.answers!, [2], at(1), now.sessions);
    expect(edit.plan).not.toBeNull();
    const plan = edit.plan!;
    expect(dayOfKind(plan, 'long').map((d) => d.dayOfWeek)).toEqual([0]);
    const tempo = dayOfKind(plan, 'tempo').map((d) => d.dayOfWeek);
    // Not Wednesday, not a day already gone, and not the day after the long run.
    expect(tempo).toHaveLength(1);
    expect(tempo[0]).toBeGreaterThanOrEqual(3);
    expect(runsOf(plan)).toHaveLength(3);
  });

  it('moving the long-run day to Tuesday on the running-plan screen does not put a second long run on Tuesday', async () => {
    await seedWeek7();
    await doRun('long', 0);
    const before = await load();
    await saveRunner(store, before, { ...formFromRunner(before.profile.answers!.runner!, lifter), longRunDay: 1 }, at(1), never);
    const now = await load();
    expect(now.profile.answers!.runner!.longRunDay).toBe(1);
    expect(where(now.plan)).toEqual(['Mon long', 'Wed tempo', 'Sat easy']);
    expect(weekParts(now.plan, now.sessions, at(1))).toMatchObject({ done: 1, total: 5 });
    // Nothing to apologise for either: the long run is done, so it is not "off its day".
    expect(runWeekNote(now.plan, now.profile.answers, at(1), now.sessions) ?? '').not.toMatch(/long run is not on the day/);
  });

  it('moving the lifting days keeps the done run where it was done', async () => {
    await seedWeek7();
    await doRun('long', 0);
    const now = await load();
    const edit = withLiftDays(now.plan, now.profile.answers!, [1, 3], at(1), now.sessions);
    expect(edit.plan).not.toBeNull();
    expect(dayOfKind(edit.plan!, 'long').map((d) => d.dayOfWeek)).toEqual([0]);
    expect(edit.plan!.days.filter((d) => d.exercises.length).map((d) => d.dayOfWeek)).toEqual([1, 3]);
    // The tempo run is not put on Tuesday, the day after the long run that was done.
    expect(dayOfKind(edit.plan!, 'tempo')[0].dayOfWeek).toBeGreaterThanOrEqual(2);
    // A different number of days needs new workouts, so the caller builds a plan.
    expect(withLiftDays(now.plan, now.profile.answers!, [1, 3, 5], at(1), now.sessions).plan).toBeNull();
  });

  it('a fresh plan keeps it too', async () => {
    await seedWeek7();
    await doRun('long', 0);
    const now = await load();
    const fresh = await generatePlan(now.profile.answers!, false, now.sessions);
    // generatePlan reads the clock: only check what does not depend on today.
    expect(runsOf(fresh).filter((r) => r.kind === 'long')).toHaveLength(1);
    // Asked on the Tuesday, the long run stays on Monday.
    const tuesday = replaceRuns(buildRulePlan(now.profile.answers!, at(1)), now.profile.answers, at(1), now.sessions).plan;
    expect(dayOfKind(tuesday, 'long').map((d) => d.dayOfWeek)).toEqual([0]);
    expect(dayOfKind(tuesday, 'tempo')[0].dayOfWeek).toBeGreaterThanOrEqual(2);
  });

  it('never puts a run still to do on a day that has already gone', async () => {
    await seedWeek7();
    const now = await load();
    // Thursday, nothing done: Monday's long run and Wednesday's tempo were missed.
    const thursday = replaceRuns(now.plan, now.profile.answers, at(3), []);
    expect(runDays(thursday.plan).every((d) => d.dayOfWeek >= 3)).toBe(true);
    // What fits without stacking the runs up is placed. The rest is left off, and the screen says so.
    expect(runsOf(thursday.plan).length + thursday.unplaced.length).toBe(3);
    const hard = runDays(thursday.plan).filter((d) => isHardRun(d.cardio!.find((c) => c.run)!.run!.kind)).map((d) => d.dayOfWeek);
    for (let i = 1; i < hard.length; i++) expect(hard[i] - hard[i - 1]).toBeGreaterThanOrEqual(2);

    // Sunday: one day left, so one run, and a plain note about the others.
    const sunday = replaceRuns(now.plan, now.profile.answers, at(6), []);
    expect(runDays(sunday.plan).map((d) => d.dayOfWeek)).toEqual([6]);
    expect(sunday.unplaced).toHaveLength(2);
    expect(placementNote(sunday)).toMatch(/no open day left this week for 2 runs .*left off rather than squeezed in/);
    // On a Monday the whole week is open, exactly as before.
    expect(replaceRuns(now.plan, now.profile.answers, at(0), []).unplaced).toEqual([]);
  });

  it('does not stack the missed runs up at the end of the week', () => {
    const run = (kind: RunKind): PlanRun => ({ kind, blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1500 }] }], distanceMi: null, week: 1, of: 8 });
    // Friday, three runs still to do: three days in a row would be the only way to fit them.
    const friday = placeRuns([], [run('easy'), run('easy'), run('long')], [], 6, { earliest: 4 });
    expect(friday.placed).toHaveLength(2);
    expect(friday.unplaced.map((r) => r.kind)).toEqual(['easy']);
    expect(friday.placed.find((x) => x.run.kind === 'long')?.dayOfWeek).toBe(6);
    // Lifts Monday to Friday, and it is Saturday: one run, so Sunday or Saturday is still a day off.
    const lifts = [0, 1, 2, 3, 4].map((dayOfWeek) => ({ dayOfWeek }));
    const saturday = placeRuns(lifts, [run('easy'), run('easy')], [], null, { earliest: 5 });
    expect(saturday.placed).toHaveLength(1);
    expect(saturday.unplaced).toHaveLength(1);
    // Placed on a Monday, the same week is left exactly as it always was: this rule is only for a week already under way.
    expect(placeRuns(lifts, [run('easy'), run('easy')], [], null, {}).placed).toHaveLength(2);
  });

  it('treats a hard run already done as fixed: nothing on its day, and no hard run the day after', () => {
    const run = (kind: RunKind): PlanRun => ({ kind, blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1800 }] }], distanceMi: null, week: 1, of: 8 });
    const done = [{ run: run('long'), dayOfWeek: 1 }];
    // Tuesday's long run is done; it is Tuesday; Wednesday is the only day the runner likes.
    const res = placeRuns([], [run('tempo'), run('easy')], [], 1, { done, earliest: 1, runDays: [2] });
    expect(res.placed.find((x) => x.run.kind === 'long')).toEqual(done[0]);
    const tempo = res.placed.find((x) => x.run.kind === 'tempo')!;
    expect(tempo.dayOfWeek).toBeGreaterThanOrEqual(3);
    expect(res.placed.filter((x) => x.dayOfWeek === 1)).toHaveLength(1);
    // A hard run done that is not one of this week's runs (after a change of goal) keeps hard runs away as well.
    const other = placeRuns([], [run('long')], [0, 1, 2, 3, 6], 4, { hardDays: [3], earliest: 4 });
    expect(other.placed.map((x) => x.dayOfWeek)).toEqual([5]);
  });

  it('a run cut short is not pinned: it is placed again with the rest', async () => {
    await seedWeek7();
    await doRun('long', 0, 0.3);
    const now = await load();
    const done = weekDone(planRunWeek(now.profile.answers!.runner!, lifter, at(1)).runs, now.sessions, at(1));
    // It does not quietly become this week's easy run either: it is a long run that was started.
    expect(done.fixed).toEqual([]);
    expect(done.rest.map((r) => r.kind).sort()).toEqual(['easy', 'long', 'tempo']);
    const plan = replaceRuns(now.plan, { ...now.profile.answers!, blackoutDays: [0] }, at(1), now.sessions).plan;
    expect(dayOfKind(plan, 'long')[0].dayOfWeek).toBeGreaterThanOrEqual(1);
  });

  it('a done run is ticked on the day it was done, whichever day it was started from', async () => {
    await seedWeek7();
    const first = await load();
    // Saturday's easy run is done on Tuesday.
    const sat = dayOfKind(first.plan, 'easy')[0];
    const run = sat.cardio![0].run!;
    await saveRun(store, { entry: guided(run), day: sat, base: null, forUser: 'local', sessionId: 'early', now: at(1, 19), startedAt: at(1, 18) });
    let now = await load();
    // Before anything is placed again, Saturday's run is the one ticked.
    expect(dayParts(sat, now.sessions, at(1, 20), now.plan).run).toBe(true);
    // Placed again on Wednesday, the done run sits on Tuesday and is ticked there.
    const again = replaceRuns(now.plan, now.profile.answers, at(2), now.sessions).plan;
    await store.savePlan(again);
    now = await load();
    const easy = dayOfKind(now.plan, 'easy');
    expect(easy.map((d) => d.dayOfWeek)).toEqual([1]);
    expect(dayParts(easy[0], now.sessions, at(2), now.plan).run).toBe(true);
    expect(weekParts(now.plan, now.sessions, at(2)).done).toBe(1);
  });

  it('opening the app late in the week puts the runs on the days that are left, and counts the ones left off as missed', async () => {
    await seedWeek7();
    // Not opened again until the Friday of the next week.
    const friday = at(4, 9, MON, 1);
    const rolled = await ensureRunWeek(store, friday);
    expect(rolled.changed).toBe(true);
    const plan = rolled.plan!;
    expect(runDays(plan).every((d) => d.dayOfWeek >= 4)).toBe(true);
    expect(runsOf(plan).length).toBeLessThan(3);
    const now = await load();
    expect(runWeekNote(plan, now.profile.answers, friday, now.sessions)).toMatch(/no open day left this week/);
    // Do the runs that were placed. One of three was never on the plan: it still counts as planned, and missed.
    const sessions = runDays(plan).map((d) => ranOn(at(d.dayOfWeek, 18, MON, 1), d.cardio![0].run!.kind, d.cardio![0].minutes, { planDayId: d.id }));
    const program = planRunWeek(now.profile.answers!.runner!, lifter, friday).runs;
    const last = lastWeekRuns(sessions, plan, mondayOf(friday), at(0, 9, MON, 2), 3, START, program);
    expect(last.planned).toBe(3);
    expect(last.completed).toBe(runsOf(plan).length);
  });
});

// ---------- 3 ----------

describe('finding 3: a long run that is skipped does not keep growing', () => {
  it('repeats the week when the long run was not done, whatever else was', () => {
    expect(advanceKind(good(4, { completed: 3, longRunMissed: true }))).toBe('repeat');
    expect(advanceKind(good(3, { completed: 2, longRunMissed: true }))).toBe('repeat');
    // Any other single run missed is still fine.
    expect(advanceKind(good(4, { completed: 3, longRunMissed: false }))).toBe('advance');
    // A week that felt too hard is still repeated lighter first.
    expect(advanceKind(good(4, { completed: 3, longRunMissed: true, longRunHard: true }))).toBe('repeat_lighter');
  });

  it('knows from the log that the long run was the one missed', () => {
    const p = runner({ goal: 'half', ability: 'run_60min', runsPerWeek: 4 });
    const answers = { ...lifter, runner: p };
    const plan = replaceRuns(buildRulePlan(answers, at(0, 9, START)), answers, at(0, 9, START), []).plan;
    const all = runDays(plan).map((d) => ({ d, run: d.cardio!.find((c) => c.run)!.run! }));
    const sessions = all.filter((x) => x.run.kind !== 'long').map((x) => ranOn(at(x.d.dayOfWeek, 18, START), x.run.kind, x.d.cardio![0].minutes, { planDayId: x.d.id }));
    const last = lastWeekRuns(sessions, plan, START, at(0, 9, START, 1), 4, START);
    expect(last).toMatchObject({ planned: 4, completed: 3, longRunMissed: true });
    // With the long run done as well, the week moves on.
    const long = all.find((x) => x.run.kind === 'long')!;
    const full = [...sessions, ranOn(at(long.d.dayOfWeek, 18, START), 'long', long.d.cardio![0].minutes, { planDayId: long.d.id })];
    expect(lastWeekRuns(full, plan, START, at(0, 9, START, 1), 4, START)).toMatchObject({ completed: 4, longRunMissed: false });
  });

  it('half, 60-minute base, 4 runs: every run but the long run for 7 weeks, and the long run never rises', async () => {
    await store.saveProfile('Ada', lifter);
    await store.savePlan(buildRulePlan(lifter, at(0, 7, START)));
    await saveRunner(store, await load(), { goal: 'half', ability: 'run_60min', runsPerWeek: 4, longRunDay: 5, raceDate: '', surface: 'outdoor' }, at(0, 7, START), never);
    const longs: number[] = [];
    let longestDone = 0;
    for (let w = 0; w < 7; w++) {
      const monday = at(0, 7, START, w);
      await ensureRunWeek(store, monday);
      const { plan } = await load();
      longs.push(long(runsOf(plan)));
      for (const d of runDays(plan)) {
        const c = d.cardio!.find((x) => x.run)!;
        if (c.run!.kind === 'long') continue;
        longestDone = Math.max(longestDone, runningMinutes(c.run!));
        await saveRun(store, { entry: guided(c.run!), day: d, base: null, forUser: 'local', sessionId: `w${w}d${d.dayOfWeek}`, now: at(d.dayOfWeek, 19, START, w), startedAt: at(d.dayOfWeek, 18, START, w) });
      }
    }
    // It was 45, 55, 65, 52, 65, 75, 85.
    expect(Math.max(...longs)).toBeLessThanOrEqual(longs[0]);
    // And it is never more than about 10 minutes over the longest run really done.
    for (const l of longs.slice(1)) expect(l).toBeLessThanOrEqual(longestDone + 10);
    expect((await load()).profile.answers!.runner!.step).toBe(0);
  });

  it('holds the long run within 10 minutes of the longest run of the last three weeks', () => {
    const p = runner({ goal: 'half', ability: 'run_60min', step: 6 });
    const d = at(0, 12, START, 6);
    const full = long(planRunWeek(p, adult, d).runs);
    expect(full).toBeGreaterThan(70);
    const held = planRunWeek({ ...p, longCapMin: 46 }, adult, d).runs;
    expect(long(held)).toBe(46);
    // Only the long run is held.
    expect(held.filter((r) => r.kind !== 'long')).toEqual(planRunWeek(p, adult, d).runs.filter((r) => r.kind !== 'long'));
    // The cap is written each week from the log, and goes when there is nothing recent to go by.
    const next = advanceRunner(p, good(3, { longestRecentMin: 36 }), at(0, 12, START, 1), adult);
    expect(next.longCapMin).toBe(46);
    expect(advanceRunner(next, good(3, { longestRecentMin: null }), at(0, 12, START, 2), adult).longCapMin).toBeUndefined();
  });

  it('never bites when every run is done: the plan is the same with the cap and without it', () => {
    for (const [goal, ability, n] of [['5k', 'run_30min', 3], ['10k', 'run_30min', 4], ['half', 'run_30min', 3], ['half', 'run_60min', 4]] as const) {
      const p = runner({ goal, ability, runsPerWeek: n });
      for (const wk of live(p, 26)) {
        const { longCapMin: _cap, ...bare } = wk.p;
        expect([goal, wk.p.step, wk.runs]).toEqual([goal, wk.p.step, planRunWeek(bare, adult, wk.date).runs]);
      }
    }
  });

  it('reads the longest recent run from the log: a timed run without its walks, a typed one as typed', () => {
    const p = runner({ goal: '10k', step: 2 });
    const plan = { weekStart: START, days: [] as PlanDay[] };
    const timed = ranOn(at(1, 18, START), 'easy', 40, { source: 'timer' });
    const typed = ranOn(at(3, 18, START), 'easy', 35);
    const old = ranOn(at(3, 18, '2025-12-01'), 'long', 90);
    const tiny = ranOn(at(4, 18, START), 'free', 2);
    expect(lastWeekRuns([timed, typed, old, tiny], plan, START, at(0, 9, START, 1), p.runsPerWeek).longestRecentMin).toBe(35);
    expect(lastWeekRuns([timed, old], plan, START, at(0, 9, START, 1), p.runsPerWeek).longestRecentMin).toBe(30);
    expect(lastWeekRuns([old], plan, START, at(0, 9, START, 1), p.runsPerWeek).longestRecentMin).toBeNull();
  });
});

// ---------- 4 ----------

describe('finding 4: time off is measured from the last week actually run', () => {
  /** The same break lived two ways: the app opened once at the end, or every week (the first idle week included). */
  function bothWays(first: RunnerProfile, weeksRun: number, idle: number, mods: RunModifiers = adult) {
    const lived = live(first, weeksRun, mods);
    const lastWeek = lived[lived.length - 1];
    const n = lastWeek.runs.length;
    const recent = Math.max(...lived.slice(-3).flatMap((x) => x.runs.map(runningMinutes)));
    const back = at(0, 12, first.stepWeek, weeksRun + idle);
    // Once: the last week was run in full, then nothing, and the app is opened `idle` weeks later.
    const once = advanceRunner(lastWeek.p, good(n, { weeksSinceLastRun: idle, longestRecentMin: idle < 3 ? recent : null }), back, mods);
    // Weekly: opened in the first idle week (when last week had just been run), then every week after.
    let weekly = advanceRunner(lastWeek.p, good(n, { longestRecentMin: recent }), at(0, 12, first.stepWeek, weeksRun), mods);
    for (let i = 1; i <= idle; i++) {
      weekly = advanceRunner(weekly, { ...offWeek(i), planned: n, longestRecentMin: i < 3 ? recent : null }, at(0, 12, first.stepWeek, weeksRun + i), mods);
    }
    return { once, weekly, back, lastRun: lastWeek };
  }

  it('10K, 15-minute base, 3 runs, perfect to week 14, four weeks off: the same week either way, at most 60%', () => {
    const { once, weekly, back, lastRun } = bothWays(runner({ ability: 'run_15min' }), 14, 4);
    expect(weekRunningMinutes(lastRun.runs)).toBe(90);
    // It was 48 minutes opened once, and 60 (two thirds) opened every week.
    expect(weekly).toEqual(once);
    const mins = weekRunningMinutes(planRunWeek(once, adult, back).runs);
    expect(mins).toBeLessThanOrEqual(0.6 * 90);
    expect(once.ran).toEqual({ week: lastRun.p.stepWeek, step: lastRun.p.step, minutes: 90, long: long(lastRun.runs) });
    expect(once.off).toMatchObject({ weeks: 4, minutes: 90 });
  });

  it('writes down the last week run when it is left behind, and keeps it through the weeks off', () => {
    const lived = live(runner(), 5);
    const p = lived[4].p;
    const next = advanceRunner(p, good(3), at(0, 12, START, 5), adult);
    expect(next.ran).toEqual({ week: p.stepWeek, step: p.step, minutes: weekRunningMinutes(lived[4].runs), long: long(lived[4].runs) });
    // A week with no run at all leaves the record as it was.
    const idle = advanceRunner(next, offWeek(1), at(0, 12, START, 6), adult);
    expect(idle.ran).toEqual(next.ran);
    expect(cleanRunnerProfile(idle, at(0, 12, START, 6))?.ran).toEqual(next.ran);
  });

  it('after 2 or 3 weeks off, comes back to a week no bigger than the last one run, with no tempo or interval run', () => {
    // The last week run is a cutback week (week 8 of the 10K): two steps back used to be a bigger week than it.
    for (const idle of [2, 3]) {
      const { once, weekly, back, lastRun } = bothWays(runner(), 8, idle);
      const wk = planRunWeek(once, adult, back);
      expect(weekly).toEqual(once);
      expect(wk.runs.some((r) => isQualityRun(r.kind))).toBe(false);
      expect(trainingMinutes(wk.runs)).toBeLessThanOrEqual(weekRunningMinutes(lastRun.runs));
      expect(long(wk.runs)).toBeLessThanOrEqual(long(lastRun.runs));
      expect(once.step).toBeLessThanOrEqual(lastRun.p.step - 2);
    }
  });

  it('gives the same week opened once or every week, and never more than 60% after four weeks: 896 cases', () => {
    const goals: RunGoal[] = ['first_5k', '5k', '10k', 'half'];
    const abilities: RunAbility[] = ['none', 'run_15min', 'run_30min', 'run_60min'];
    const older: RunModifiers = { birthYear: 1966, limitations: [] };
    let cases = 0;
    const bad: string[] = [];
    for (const goal of goals) {
      for (const ability of abilities) {
        for (const runsPerWeek of [3, 4] as const) {
          for (const [who, mods] of [['normal', adult], ['60', older]] as const) {
            for (const weeksRun of [2, 4, 5, 8, 9, 12, 14, 20]) {
              for (const idle of [2, 4]) {
                // The half marathon is only offered from a 30-minute base.
                if (!goalAvailable(goal, ability)) continue;
                cases++;
                const name = `${goal}/${ability}/${runsPerWeek}/${who}/ran ${weeksRun}/off ${idle}`;
                const first = newRunnerProfile({ goal, ability, runsPerWeek, longRunDay: 5, raceDate: '', surface: 'outdoor' }, at(0, 12, START), mods);
                const { once, weekly, back, lastRun } = bothWays(first, weeksRun, idle, mods);
                if (JSON.stringify(once) !== JSON.stringify(weekly)) bad.push(`${name}: opened once step ${once.step}, opened weekly step ${weekly.step}`);
                const was = weekRunningMinutes(lastRun.runs);
                const now = trainingMinutes(planRunWeek(once, mods, back).runs);
                // The very first run/walk rung is the floor: there is nothing smaller to go back to.
                const floor = now === 3 * RUN_WALK_STAGES[0].reps * RUN_WALK_STAGES[0].runMin;
                if (idle === 4 && now > 0.6 * was && !floor) bad.push(`${name}: back at ${now} of ${was} minutes`);
                // On run/walk "no bigger" is the rung, not the minutes: two runs of 15 minutes are an easier week than one of 20.
                const onLadder = planRunWeek(once, mods, back).runs.some((r) => r.kind === 'run_walk') || planRunWeek(once, mods, back).phase === 'run_walk';
                if (idle === 2 && now > was && !onLadder) bad.push(`${name}: back at ${now}, more than the ${was} last run`);
                if (idle === 2 && onLadder && once.step > Math.max(0, lastRun.p.step - 1)) bad.push(`${name}: not back a rung`);
                if (planRunWeek(once, mods, back).runs.some((r) => isQualityRun(r.kind))) bad.push(`${name}: a tempo or interval run in the first week back`);
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(896);
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it('one week off: the week that was not run is still the week to run, lighter week and all', () => {
    const lived = live(runner(), 5);
    const p = lived[4].p;
    const hardWeek = good(3, { efforts: ['hard', 'hard', 'right'] });
    // Opened in the idle week: last week felt hard, so this one is the same step, lighter.
    const lighter = advanceRunner(p, hardWeek, at(0, 12, START, 5), adult);
    expect(lighter).toMatchObject({ step: p.step, lighter: true });
    const weekly = advanceRunner(lighter, offWeek(1), at(0, 12, START, 6), adult);
    const once = advanceRunner(p, { ...hardWeek, weeksSinceLastRun: 1 }, at(0, 12, START, 6), adult);
    expect(weekly).toEqual(once);
    expect(once).toMatchObject({ step: p.step, lighter: true });
  });
});

// ---------- 5 ----------

describe('finding 5: changing how many runs a week never jumps the week', () => {
  const formOf = (p: RunnerProfile, runsPerWeek: 3 | 4): RunnerForm => ({ ...formFromRunner(p, lifter), runsPerWeek });

  it('3 to 4 runs: no longer a long run than this week had, and no more running in all than a normal week may grow by', () => {
    for (const goal of ['5k', '10k', 'half'] as const) {
      for (const ability of ['run_30min', 'run_60min'] as const) {
        for (const wk of live(runner({ goal, ability }), 12).slice(2)) {
          const was = planRunWeek(wk.p, adult, wk.date).runs;
          const next = editRunnerProfile(wk.p, formOf(wk.p, 4), wk.date, adult);
          const now = planRunWeek(next, adult, wk.date).runs;
          const name = `${goal}/${ability} step ${wk.p.step}`;
          expect([name, now.length]).toEqual([name, was.some((r) => r.kind === 'race') ? was.length : 4]);
          expect([name, trainingMinutes(now) <= Math.floor(trainingMinutes(was) * 1.1)]).toEqual([name, true]);
          expect([name, long(now) <= long(was)]).toEqual([name, true]);
          expect(next.step).toBeLessThanOrEqual(wk.p.step);
          // It was 11 to 18% more running at once, with the long run up by as much as 12 minutes.
          const jumped = planRunWeek({ ...wk.p, runsPerWeek: 4 }, adult, wk.date).runs;
          if (!was.some((r) => r.kind === 'race')) expect(trainingMinutes(now)).toBeLessThanOrEqual(trainingMinutes(jumped));
        }
      }
    }
  });

  it('the 10K long run no longer goes from 36 to 48 with the fourth run', () => {
    const wk = live(runner(), 2)[1];
    expect(long(wk.runs)).toBe(36);
    const next = editRunnerProfile(wk.p, formOf(wk.p, 4), wk.date, adult);
    const now = planRunWeek(next, adult, wk.date).runs;
    expect(long(now)).toBeLessThanOrEqual(36);
    // 88 minutes with 3 runs. It was 99 with 4 at the same step; one step back it is 90.
    expect(weekRunningMinutes(wk.runs)).toBe(88);
    expect(next.step).toBe(0);
    expect(weekRunningMinutes(now)).toBe(90);
  });

  it('in the first week of a plan the 4-run week is done lighter, within the normal weekly allowance', () => {
    const p = runner();
    const was = planRunWeek(p, adult, at(0, 12, START)).runs;
    const next = editRunnerProfile(p, formOf(p, 4), at(0, 12, START), adult);
    expect(next).toMatchObject({ step: 0, lighter: true, runsPerWeek: 4 });
    const now = planRunWeek(next, adult, at(0, 12, START)).runs;
    expect(now.map(runningMinutes)).toEqual([18, 18, 27, 18]);
    expect(weekRunningMinutes(now)).toBeLessThanOrEqual(Math.floor(weekRunningMinutes(was) * 1.1));
    expect(long(now)).toBeLessThanOrEqual(long(was));
  });

  it('4 to 3 runs: no single run gets longer', () => {
    for (const goal of ['5k', '10k', 'half'] as const) {
      for (const ability of ['run_30min', 'run_60min'] as const) {
        for (const wk of live(runner({ goal, ability, runsPerWeek: 4 }), 12)) {
          const was = planRunWeek(wk.p, adult, wk.date).runs;
          if (was.some((r) => r.kind === 'race')) continue;
          const next = editRunnerProfile(wk.p, formOf(wk.p, 3), wk.date, adult);
          const now = planRunWeek(next, adult, wk.date).runs;
          const name = `${goal}/${ability} step ${wk.p.step}`;
          const longest = (runs: PlanRun[], pick: (r: PlanRun) => boolean) => Math.max(0, ...runs.filter(pick).map(runningMinutes));
          expect([name, now.length]).toEqual([name, 3]);
          expect([name, long(now) <= long(was)]).toEqual([name, true]);
          expect([name, longest(now, (r) => r.kind === 'easy') <= longest(was, (r) => r.kind === 'easy')]).toEqual([name, true]);
          expect([name, longest(now, (r) => r.kind !== 'long') <= longest(was, (r) => r.kind !== 'long')]).toEqual([name, true]);
        }
      }
    }
  });

  it('holds the easy runs for the week of the change only, and leaves the run/walk weeks alone', () => {
    const p = runner({ runsPerWeek: 4 });
    const next = editRunnerProfile(p, formOf(p, 3), at(0, 12, START), adult);
    expect(next.easyCapMin).toBe(20);
    expect(cleanRunnerProfile(next, at(0, 12, START))?.easyCapMin).toBe(20);
    // Next week the hold is gone and the plan carries on as written.
    expect(advanceRunner(next, good(3), at(0, 12, START, 1), adult).easyCapMin).toBeUndefined();
    const ladder = runner({ ability: 'none', step: 3 });
    expect(editRunnerProfile(ladder, formOf(ladder, 4), at(0, 12, START), adult)).toEqual({ ...ladder, runsPerWeek: 4, longRunDay: formOf(ladder, 4).longRunDay });
  });
});

// ---------- 6 and 9 ----------

describe('finding 9: the half marathon plan builds far enough', () => {
  it('is 24 weeks from a 30-minute base and 18 from an hour, and the long run reaches 100 minutes', () => {
    expect(HALF_PLAN).toEqual({ weeks: 24, weeksStrong: 18, raceMaxOfLongest: 1.5 });
    for (const [ability, n, weeks] of [['run_30min', 3, 24], ['run_30min', 4, 24], ['run_60min', 3, 18], ['run_60min', 4, 18]] as const) {
      const p = runner({ goal: 'half', ability, runsPerWeek: n });
      expect(programWeeks(p, adult, at(0, 12, START))).toBe(weeks);
      const lived = live(p, weeks);
      const longs = lived.map((w) => long(w.runs));
      expect([ability, n, Math.max(...longs) >= 100]).toEqual([ability, n, true]);
      expect(Math.max(...longs)).toBeLessThanOrEqual(120);
      // The longest long run is in the last weeks of building, and race day is one run without stopping.
      expect(longs.indexOf(Math.max(...longs))).toBeGreaterThanOrEqual(weeks - 4);
      const race = lived[weeks - 1].runs.find((r) => r.kind === 'race')!;
      expect(race.blocks[1]).toEqual({ reps: 1, steps: [{ kind: 'run', seconds: 150 * 60 }] });
      // The weekly limits still hold: 10% on the week, 10 minutes on the long run.
      let best = 0;
      let bestLong = 0;
      for (const w of lived.slice(0, weeks - 1)) {
        const mins = weekRunningMinutes(w.runs);
        if (best) expect([w.p.step, mins <= Math.floor(best * 1.1) + 1]).toEqual([w.p.step, true]);
        if (bestLong) expect([w.p.step, long(w.runs) <= bestLong + 10]).toEqual([w.p.step, true]);
        best = Math.max(best, mins);
        bestLong = Math.max(bestLong, long(w.runs));
      }
    }
  });

  it('the week-by-week long runs, 3 runs a week', () => {
    const longs = (ability: RunAbility, weeks: number) => live(runner({ goal: 'half', ability }), weeks).map((w) => long(w.runs));
    expect(longs('run_30min', 24)).toEqual([30, 38, 46, 37, 46, 55, 63, 50, 63, 63, 72, 58, 72, 72, 82, 66, 82, 82, 92, 74, 92, 102, 77, 0]);
    expect(longs('run_60min', 18)).toEqual([45, 54, 64, 51, 64, 74, 84, 67, 84, 84, 94, 75, 94, 94, 104, 83, 78, 0]);
  });

  it('gets there at the slower pace too, in about twice the weeks', () => {
    const older: RunModifiers = { birthYear: 1966, limitations: [] };
    for (const [ability, weeks] of [['run_30min', 46], ['run_60min', 34]] as const) {
      const p = newRunnerProfile({ goal: 'half', ability, runsPerWeek: 3, longRunDay: 5, raceDate: '', surface: 'outdoor' }, at(0, 12, START), older);
      expect(p.slow).toBe(true);
      expect(programWeeks(p, older, at(0, 12, START))).toBe(weeks);
      const lived = live(p, weeks, older);
      expect(Math.max(...lived.map((w) => long(w.runs)))).toBeGreaterThanOrEqual(100);
      expect(lived[weeks - 1].runs.find((r) => r.kind === 'race')!.blocks[1].steps).toHaveLength(1);
    }
  });

  it('holds half-marathon readiness to 1.5 times the longest run, and the shorter races to 2', () => {
    const unready = (goal: RunGoal, weeksOut: number) => planRunWeek(runner({ goal, raceDate: iso(at(5, 12, START, weeksOut - 1)) }), adult, at(0, 12, START)).raceUnready;
    // 22 weeks reaches a 92 minute long run: enough at 2 times, not at 1.5 times, for a 150 minute race.
    expect(unready('half', 22)).toBe(true);
    expect(unready('half', 24)).toBe(false);
    // The 10K: a 49 minute long run before a 70 minute race is 1.43 times, inside its limit of 2.
    expect(unready('10k', 10)).toBe(false);
    expect(Math.max(...live(runner(), 10).map((w) => long(w.runs)))).toBe(49);
  });

  it('suggests the 10K, one tap, when the half marathon’s race date leaves too few weeks', () => {
    const close = newRunnerProfile({ goal: 'half', ability: 'run_30min', runsPerWeek: 3, longRunDay: 5, raceDate: iso(at(5, 12, START, 11)), surface: 'outdoor' }, at(0, 12, START), adult);
    expect(runnerSuggestion(close, adult, at(0, 12, START))).toBe('10k');
    // The honest message is still there.
    expect(runnerSummary(close, adult, at(0, 12, START)).join(' ')).toMatch(/full program takes 24 weeks from here.*Val can’t safely get you ready for a half marathon/);
    const far = { ...close, raceDate: iso(at(5, 12, START, 23)) };
    expect(runnerSuggestion(far, adult, at(0, 12, START))).toBeNull();
    expect(runnerSuggestion({ ...close, raceDate: null }, adult, at(0, 12, START))).toBeNull();
    expect(runnerSuggestion({ ...close, goal: '10k' }, adult, at(0, 12, START))).toBeNull();
    // Once the race has passed there is nothing to switch for.
    expect(runnerSuggestion(close, adult, at(0, 12, START, 30))).toBeNull();
  });

  it('never brings in the first tempo run in the last building week', () => {
    // 12 weeks to race day: the tempo run would first appear in week 10, the last building week. (This was the old 12-week half.)
    const p = runner({ goal: 'half', raceDate: iso(at(5, 12, START, 11)) });
    const lived = live(p, 12);
    expect(lived.map((w) => w.phase).slice(-3)).toEqual(['peak', 'taper', 'taper']);
    expect(lived.flatMap((w) => w.runs).some((r) => isQualityRun(r.kind))).toBe(false);
    // With one more week of room it is in the plan as before, from week 10.
    const roomy = live(runner({ goal: 'half', raceDate: iso(at(5, 12, START, 12)) }), 13);
    expect(roomy.map((w) => w.runs.some((r) => r.kind === 'tempo'))).toEqual([false, false, false, false, false, false, false, false, false, true, true, true, false]);
    // The default plans all bring it in with weeks to spare.
    for (const goal of ['5k', '10k', 'half'] as const) expect(live(runner({ goal }), 24).some((w) => w.phase === 'build' && w.runs.some((r) => r.kind === 'tempo'))).toBe(true);
  });
});

describe('finding 6: a program with no race date never ends in a race it has not built to', () => {
  it('every default program builds far enough for its race day, so the ending below is a safeguard', () => {
    for (const goal of ['5k', '10k', 'half'] as const) {
      for (const ability of ['none', 'run_5min', 'run_15min', 'run_30min', 'run_60min'] as const) {
        for (const n of [3, 4] as const) {
          for (const slow of [false, true]) {
            const wk = planRunWeek(runner({ goal, ability, runsPerWeek: n, slow }), adult, at(0, 12, START));
            expect([goal, ability, n, slow, wk.baseOnly]).toEqual([goal, ability, n, slow, false]);
          }
        }
      }
    }
  });

  describe('with a plan too short to get there (the old 12-week half)', () => {
    const was = { ...HALF_PLAN };
    beforeEach(() => {
      HALF_PLAN.weeks = 12;
    });
    const restore = () => Object.assign(HALF_PLAN, was);

    it('has no race-labelled run: it ends with its last long run, then keeps running steady', () => {
      try {
        const lived = live(runner({ goal: 'half' }), 14);
        // Ten building weeks, no taper, no race.
        expect(lived.flatMap((w) => w.runs).some((r) => r.kind === 'race')).toBe(false);
        expect(lived.slice(0, 10).map((w) => w.phase)).toEqual(['base', 'base', 'base', 'base', 'base', 'base', 'base', 'base', 'base', 'peak']);
        expect(lived.slice(10).every((w) => w.phase === 'maintain')).toBe(true);
        const longs = lived.slice(0, 10).map((w) => long(w.runs));
        expect(Math.max(...longs)).toBe(63);
        expect(longs[9]).toBe(63);
        const first = planRunWeek(lived[0].p, adult, lived[0].date);
        expect(first).toMatchObject({ baseOnly: true, raceUnready: false, week: 1, of: 10, weeksToRace: null });
        // The step never runs on into taper or race weeks.
        expect(Math.max(...lived.map((w) => w.p.step))).toBe(9);
        expect(lived[10].p).toMatchObject({ step: 9, peakStep: 9 });
        expect(lived[10].p.afterRace).toBeUndefined();
      } finally {
        restore();
      }
    });

    it('says so in plain words, and how to carry on', () => {
      try {
        const p = newRunnerProfile({ goal: 'half', ability: 'run_30min', runsPerWeek: 3, longRunDay: 5, raceDate: '', surface: 'outdoor' }, at(0, 12, START), adult);
        const lines = runnerSummary(p, adult, at(0, 12, START));
        expect(lines[0]).toBe('10 weeks of mostly easy running towards the Half marathon, with a lighter week every fourth week.');
        expect(lines[2]).toBe(
          'No race date, so the plan moves at its own pace. It builds your long run up to about 63 minutes. ' +
            'That is a solid base, but not yet far enough to be ready for a half marathon, so the plan ends there and has no race day in it. ' +
            'When you get there, add a race date and Val plans the way to it, or update how far you can run to keep building.',
        );
        expect(runnerWeekLabel(p, adult, at(0, 12, START))).toBe('Week 1 of 10');
      } finally {
        restore();
      }
    });
  });

  it('the constants are back as they were', () => {
    expect(HALF_PLAN.weeks).toBe(24);
  });
});

// ---------- 7 ----------

describe('finding 7: a restored running profile has its runs on the plan straight away', () => {
  it('places this week’s runs when the backup is imported, not next Monday', async () => {
    const saved = newRunnerProfile(form10k, at(0, 7), lifter);
    await store.saveProfile('Ada', lifter);
    await store.savePlan(buildRulePlan(lifter, at(0, 7)));
    expect(runsOf((await load()).plan)).toEqual([]);

    // Wednesday: the backup comes in through the same path the screen uses.
    const backup = JSON.stringify({ kind: 'valere-backup', version: 1, sessions: [], profile: { displayName: 'Ada', answers: { ...lifter, runner: saved } } });
    const parsed = parseImport(backup, { userId: 'local', now: at(2) } as Parameters<typeof parseImport>[1]);
    expect(parsed.runner).not.toBeNull();
    expect(await restoreRunner(store, parsed.runner!, at(2))).toBe(true);

    const now = await load();
    expect(now.profile.answers!.runner).toMatchObject({ goal: '10k', step: 0 });
    expect(runsOf(now.plan).length).toBeGreaterThan(0);
    expect(now.plan.weekStart).toBe(MON);
    // From Wednesday on, and the lifts untouched.
    expect(runDays(now.plan).every((d) => d.dayOfWeek >= 2)).toBe(true);
    expect(now.plan.days.filter((d) => d.exercises.length).map((d) => d.dayOfWeek)).toEqual([2, 4]);
    // Nothing more happens when Today is opened that week.
    expect((await ensureRunWeek(store, at(3))).changed).toBe(false);
  });

  it('leaves a running program already on the account alone', async () => {
    const mine = newRunnerProfile({ ...form10k, goal: '5k' }, at(0, 7), lifter);
    await store.saveProfile('Ada', { ...lifter, runner: mine });
    await store.savePlan(buildRulePlan(lifter, at(0, 7)));
    expect(await restoreRunner(store, newRunnerProfile(form10k, at(0, 7), lifter), at(2))).toBe(false);
    expect((await load()).profile.answers!.runner!.goal).toBe('5k');
  });

  it('puts the profile back when the plan cannot be saved', async () => {
    await store.saveProfile('Ada', lifter);
    await store.savePlan(buildRulePlan(lifter, at(0, 7)));
    jest.spyOn(store, 'savePlan').mockRejectedValueOnce(new Error('no room'));
    await expect(restoreRunner(store, newRunnerProfile(form10k, at(0, 7), lifter), at(2))).rejects.toThrow('no room');
    expect((await load()).profile.answers!.runner ?? null).toBeNull();
  });
});

// ---------- 8 ----------

describe('finding 8: a program that was started again does not skip a rung on the strength of weeks before it', () => {
  const ladderPlan = (weekStart: string): WeeklyPlan => ({
    weekStart,
    rationale: '',
    source: 'rules',
    days: [0, 2, 4].map((d) => ({ id: `day-${d}`, dayOfWeek: d, title: 'Run and walk', exercises: [], cardio: [{ machine: 'outdoor' as const, name: 'Run and walk', minutes: 30, cue: '', run: { kind: 'run_walk' as const, blocks: [{ reps: 1, steps: [{ kind: 'run' as const, seconds: 1200 }] }], distanceMi: null, week: 1, of: 9 } }] })),
  });
  const easyWeek = (monday: string) => [0, 2, 4].map((d) => ranOn(at(d, 7, monday), 'run_walk', 30, { effort: 'easy' }));
  const sessions = [...easyWeek('2026-03-09'), ...easyWeek('2026-03-16')];
  const now = at(0, 9, '2026-03-23');

  it('counts only the weeks since the program started', () => {
    // Started again on the 16th: the easy week of the 9th belongs to the program before.
    const last = lastWeekRuns(sessions, ladderPlan('2026-03-16'), '2026-03-16', now, 3, '2026-03-16');
    expect(last.easyWeeks).toBe(1);
    expect(advanceKind(last)).toBe('advance');
    // Started on the 9th, both weeks count, as before.
    const both = lastWeekRuns(sessions, ladderPlan('2026-03-16'), '2026-03-16', now, 3, '2026-03-09');
    expect(both.easyWeeks).toBe(2);
    expect(advanceKind(both)).toBe('skip_stage');
  });

  it('through the store: one easy week after a restart moves up one rung, not two', async () => {
    await store.saveProfile('Ada', lifter);
    await store.savePlan(buildRulePlan(lifter, at(0, 7, '2026-03-09')));
    const first: RunnerForm = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, longRunDay: 5, raceDate: '', surface: 'outdoor' };
    await saveRunner(store, await load(), first, at(0, 7, '2026-03-09'), never);
    for (const s of easyWeek('2026-03-09')) await store.saveSession(s);
    // The next Monday they say they can run 5 minutes: the program starts again from a higher rung.
    await ensureRunWeek(store, at(0, 7, '2026-03-16'));
    await saveRunner(store, await load(), { ...first, ability: 'run_5min' }, at(0, 8, '2026-03-16'), never);
    expect((await load()).profile.answers!.runner).toMatchObject({ step: 0, startedOn: '2026-03-16' });
    for (const s of easyWeek('2026-03-16')) await store.saveSession(s);
    await ensureRunWeek(store, now);
    const runner2 = (await load()).profile.answers!.runner!;
    expect(runner2.step).toBe(1);
    expect(runner2.skippedOn).toBeUndefined();
  });
});

// ---------- 10 ----------

describe('finding 10: smaller fixes', () => {
  const run = (kind: RunKind, minutes = 30): PlanRun => ({ kind, blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: minutes * 60 }] }], distanceMi: null, week: 1, of: 8 });

  describe('starting the program again', () => {
    it('keeps the day of last week’s last hard run', () => {
      const p = runner({ prevHardDay: 6, longRunDay: 6, step: 4 });
      const next = editRunnerProfile(p, { goal: '5k', ability: 'run_30min', runsPerWeek: 3, longRunDay: 0, raceDate: '', surface: 'outdoor' }, at(0, 8), adult);
      expect(next).toMatchObject({ goal: '5k', step: 0, prevHardDay: 6 });
      // A brand new profile has none.
      expect(newRunnerProfile(form10k, at(0, 8), adult).prevHardDay).toBeUndefined();
    });

    it('a Sunday long run, then a new goal on Monday morning with the long run on Mondays: no long run that Monday', async () => {
      await seedWeek7({ longRunDay: 6 });
      await doRun('long', 6);
      const nextMonday = at(0, 7, MON, 1);
      await ensureRunWeek(store, nextMonday);
      expect((await load()).profile.answers!.runner!.prevHardDay).toBe(6);
      const before = await load();
      await saveRunner(store, before, { goal: '5k', ability: 'run_30min', runsPerWeek: 3, longRunDay: 0, raceDate: '', surface: 'outdoor' }, at(0, 8, MON, 1), never);
      const now = await load();
      expect(now.profile.answers!.runner).toMatchObject({ goal: '5k', step: 0, prevHardDay: 6 });
      expect(dayOfKind(now.plan, 'long')[0].dayOfWeek).not.toBe(0);
      expect(runWeekNote(now.plan, now.profile.answers, at(0, 8, MON, 1), now.sessions)).toMatch(/long run is not on the day you picked/);
    });
  });

  it('moves the long run off its day, and says so, before it puts hard runs back to back', () => {
    // Leg days Monday to Friday, the weekend blacked out, long-run day Monday, a hard run last Sunday.
    const legs = [0, 1, 2, 3, 4].map((dayOfWeek) => ({ dayOfWeek, exercises: [{ name: 'Back squat' }] }));
    const res = placeRuns(legs, [run('easy'), run('easy'), run('long')], [5, 6], 0, { prevHardDay: 6 });
    const longDay = res.placed.find((x) => x.run.kind === 'long')!.dayOfWeek;
    expect(longDay).not.toBe(0);
    expect(res.compromises).toContain('long_run_day');
    expect(res.compromises).not.toContain('hard_runs_close');
    // Inside the week too: a tempo run and a long run are never side by side when another day is open.
    const two = placeRuns(legs, [run('tempo'), run('long')], [], 5, {});
    const days = two.placed.map((x) => x.dayOfWeek);
    expect(Math.abs(days[0] - days[1])).toBeGreaterThanOrEqual(2);
  });

  describe('race week', () => {
    const raceWeek = (raceDow: number, goal: RunGoal = '10k') => {
      const raceDate = iso(at(raceDow, 12, START, 9));
      const p = runner({ goal, raceDate, step: 8, stepWeek: iso(at(0, 12, START, 9)) });
      const wk = planRunWeek(p, adult, at(0, 12, START, 9));
      return { p, wk, placed: placeRuns([], wk.runs, [], 5, { ...wk.limits, raceDay: raceDow }) };
    };

    it('has nothing the day before race day or after it: the short runs sit at least two days before', () => {
      for (let raceDow = 0; raceDow < 7; raceDow++) {
        const { wk, placed } = raceWeek(raceDow);
        expect(wk.raceWeek).toBe(true);
        expect(placed.unplaced).toEqual([]);
        expect(placed.placed.find((x) => x.run.kind === 'race')?.dayOfWeek).toBe(raceDow);
        const others = placed.placed.filter((x) => x.run.kind !== 'race').map((x) => x.dayOfWeek);
        expect([raceDow, others.every((d) => d <= raceDow - 2)]).toEqual([raceDow, true]);
        // Two short runs when there is room for them, fewer for a race early in the week.
        expect([raceDow, others.length]).toEqual([raceDow, Math.max(0, Math.min(2, raceDow - 1))]);
      }
    });

    it('keeps the day before a Monday race free, and the day after a Sunday race', () => {
      const before = planRunWeek(runner({ raceDate: iso(at(0, 12, START, 9)), step: 8 }), adult, at(0, 12, START, 8));
      expect(before.limits.keepFree).toEqual([6]);
      const placedBefore = placeRuns([], before.runs, [], 6, before.limits);
      expect(placedBefore.placed.some((x) => x.dayOfWeek === 6)).toBe(false);
      const after = planRunWeek(runner({ raceDate: iso(at(6, 12, START, 9)), step: 8 }), adult, at(0, 12, START, 10));
      expect(after.phase).toBe('maintain');
      expect(after.limits.keepFree).toEqual([0]);
      expect(placeRuns([], after.runs, [], 0, after.limits).placed.some((x) => x.dayOfWeek === 0)).toBe(false);
    });

    it('holds for a race reached on run/walk as well', () => {
      const raceDate = iso(at(2, 12, START, 3));
      const p = runner({ goal: '5k', ability: 'none', raceDate, step: 3, stepWeek: iso(at(0, 12, START, 3)) });
      const wk = planRunWeek(p, adult, at(0, 12, START, 3));
      expect(wk.runs.map((r) => r.kind)).toEqual(['run_walk', 'race']);
      const placed = placeRuns([], wk.runs, [], 5, { ...wk.limits, raceDay: 2 });
      expect(placed.placed.map((x) => [x.dayOfWeek, x.run.kind])).toEqual([[0, 'run_walk'], [2, 'race']]);
      // Race week had one session of its rung at most, so it does not move the runner up a rung.
      const next = advanceRunner(p, good(2), at(0, 12, START, 4), adult);
      expect(next.step).toBe(3);
    });
  });

  it('says every rule the week gave up, and never hides a week with no rest day', () => {
    const note = placementNote({ unplaced: [], compromises: ['long_run_day', 'no_rest_day', 'on_leg_day'] })!;
    expect(note).toBe(
      'Your long run is not on the day you picked this week. That day was not open. ' +
        'This week has no day without a run or a lift. ' +
        'One of your harder runs shares a day with leg work this week. There was no better day for it.',
    );
    expect(placementNote({ unplaced: [run('easy')], compromises: ['no_rest_day'] })).toBe(
      'There was no open day left this week for one run (easy run), so it is left off rather than squeezed in. This week has no day without a run or a lift.',
    );
    expect(placementNote({ unplaced: [], compromises: [] })).toBeNull();
  });

  describe('after a race reached on a short build', () => {
    // A 10K raced four weeks in: the plan had five more weeks of building in it.
    const raced = () => live(runner({ raceDate: iso(at(5, 12, START, 3)) }), 16);

    it('has the short easy week, then builds on from where the runner got to instead of staying at 80%', () => {
      const lived = raced();
      const mins = lived.map((w) => weekRunningMinutes(w.runs));
      expect(lived[3].runs.some((r) => r.kind === 'race')).toBe(true);
      // The week after the race is short and easy.
      expect(lived[4].phase).toBe('maintain');
      expect(mins[4]).toBeLessThan(60);
      // Then the step it reached, in full and with no tempo run, and on from there a week at a time.
      expect(lived[5].p).toMatchObject({ step: lived[3].p.step, building: true, easyWeek: true });
      expect(lived[5].p.peakStep).toBeUndefined();
      expect(lived[5].runs.some((r) => isQualityRun(r.kind))).toBe(false);
      // The step it reached had only been run as the lighter week before the race. In full it is within the usual 10% of the biggest week so far.
      expect(mins[5]).toBeLessThanOrEqual(Math.floor(Math.max(...mins.slice(0, 3)) * 1.1));
      for (let w = 6; w < 11; w++) expect(lived[w].p.step).toBe(lived[w - 1].p.step + 1);
      // It was 78 minutes a week for ever.
      expect(new Set(mins.slice(6)).size).toBeGreaterThan(1);
      expect(Math.max(...mins.slice(6))).toBeGreaterThan(78);
    });

    it('keeps the weekly limits on the way, has no second race, and holds steady once the building weeks are done', () => {
      const lived = raced();
      expect(lived.slice(4).flatMap((w) => w.runs).some((r) => r.kind === 'race')).toBe(false);
      let best = Math.max(...lived.slice(0, 3).map((w) => weekRunningMinutes(w.runs)));
      let bestLong = Math.max(...lived.slice(0, 3).map((w) => long(w.runs)));
      for (const w of lived.slice(5)) {
        if (w.phase === 'maintain') continue;
        const mins = weekRunningMinutes(w.runs);
        expect([w.p.step, mins <= Math.floor(best * 1.1) + 1]).toEqual([w.p.step, true]);
        expect([w.p.step, long(w.runs) <= bestLong + 10]).toEqual([w.p.step, true]);
        best = Math.max(best, mins);
        bestLong = Math.max(bestLong, long(w.runs));
      }
      // The 10K has nine building weeks (steps 0 to 8). After the last of them: steady, as for anyone who finished the plan.
      const end = lived[lived.length - 1];
      expect(end.phase).toBe('maintain');
      expect(end.p).toMatchObject({ step: 8, peakStep: 8 });
      expect(end.p.building).toBeUndefined();
    });

    it('says what is going on', () => {
      const lived = raced();
      expect(runnerWeekLabel(lived[6].p, adult, lived[6].date)).toBe('Race day is behind you. Val is building your running on from where you got to.');
      expect(runnerSummary(lived[6].p, adult, lived[6].date).join(' ')).toMatch(/has passed\. The plan had more building in it, so it carries on from where you got to/);
      expect(runnerWeekLabel(lived[15].p, adult, lived[15].date)).toBe('Program finished. Val is keeping your running easy and steady.');
    });

    it('leaves a runner who finished the whole build steady, as before', () => {
      const lived = live(runner({ raceDate: iso(at(5, 12, START, 9)) }), 14);
      expect(lived.slice(10).every((w) => w.phase === 'maintain')).toBe(true);
      expect(lived[13].p.building).toBeUndefined();
    });
  });

  describe('program state from a backup file', () => {
    const now = at(0, 12, START, 10);
    const honest = runner({ goal: 'half', step: 9, stepWeek: iso(at(0, 12, START, 9)) });

    it('keeps a profile that fits its program, with the pace worked out again for the person restoring it', () => {
      expect(restoredRunnerProfile(honest, adult, now)).toEqual(honest);
      // The file says "all sessions" for someone who is 14: not believed.
      const teen = restoredRunnerProfile({ ...honest, quality: 'all', slow: false }, { birthYear: 2012, limitations: [] }, now);
      expect(teen).toMatchObject({ step: 9, quality: 'none', slow: true });
      expect(restoredRunnerProfile({ ...honest, quality: 'all' }, { birthYear: 1990, limitations: ['knees'] }, now)).toMatchObject({ quality: 'tempo', slow: true });
    });

    it('starts the program again from its first step, keeping the goal settings, when the position cannot be right', () => {
      const settings: Pick<RunnerProfile, 'goal' | 'ability' | 'runsPerWeek' | 'surface' | 'longRunDay' | 'runDays'> = { goal: 'half', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', longRunDay: 5, runDays: [1, 3, 5] };
      const planted: Partial<RunnerProfile>[] = [
        // Further on than the program is long.
        { step: 200 },
        // "The program is over" with no race behind it and nowhere near the end.
        { step: 3, peakStep: 3 },
        { step: 9, peakStep: 60 },
        // A last week run that the program had not reached.
        { step: 2, ran: { week: START, step: 20, minutes: 400, long: 120 } },
      ];
      for (const over of planted) {
        const out = restoredRunnerProfile({ ...honest, ...settings, raceDate: iso(at(5, 12, START, 30)), ...over }, adult, now);
        expect(out).toEqual({ ...settings, raceDate: iso(at(5, 12, START, 30)), startedOn: mondayOf(now), stepWeek: mondayOf(now), step: 0, slow: false, quality: 'all' });
      }
      // The end of the program really reached, or a race really run, is kept.
      expect(restoredRunnerProfile({ ...honest, step: 21, peakStep: 21 }, adult, now)).toMatchObject({ step: 21, peakStep: 21 });
      const racePast = { ...honest, raceDate: iso(at(5, 12, START, 5)), step: 4, peakStep: 4 };
      expect(restoredRunnerProfile(racePast, adult, now)).toMatchObject({ step: 4, peakStep: 4 });
      // A race date already gone is not carried into a program that starts again.
      expect(restoredRunnerProfile({ ...racePast, step: 200 }, adult, now).raceDate).toBeUndefined();
    });

    it('is what a backup goes through on its way in', () => {
      const planted = cleanRunnerProfile({ ...honest, step: 200, peakStep: 200, quality: 'all' }, now)!;
      const out = withRestoredRunner({ ...lifter, birthYear: 2012 }, planted, now)!;
      expect(out.runner).toMatchObject({ goal: 'half', step: 0, quality: 'none', slow: true, startedOn: mondayOf(now) });
      expect(out.runner!.peakStep).toBeUndefined();
    });
  });

  it('turns away planned runs no program would write', () => {
    const steps = (kind: RunKind, minutes: number, reps = 1): unknown => ({ kind, blocks: [{ reps, steps: [{ kind: 'run', seconds: minutes * 60 }] }], week: 1, of: 8 });
    // No single step is longer than three hours.
    expect(cleanPlanRun(steps('race', 181))).toBeNull();
    expect(cleanPlanRun(steps('race', 180))).not.toBeNull();
    // Nothing but race day has more than 150 minutes of running: the longest long run any goal builds to is 120.
    for (const kind of ['easy', 'long', 'tempo', 'intervals', 'run_walk'] as const) {
      expect([kind, cleanPlanRun(steps(kind, 151))]).toEqual([kind, null]);
      expect([kind, cleanPlanRun(steps(kind, 76, 2))]).toEqual([kind, null]);
      expect(cleanPlanRun(steps(kind, 120))).not.toBeNull();
    }
    // Every run the program writes still passes, the half marathon's race day included.
    for (const goal of ['first_5k', '5k', '10k', 'half'] as const) {
      for (const wk of live(runner({ goal }), 24)) for (const r of wk.runs) expect(cleanPlanRun(r)).toEqual(r);
    }
  });

  describe('a run is dated by when it was run, not by when Save was pressed', () => {
    const entry: CardioEntry = { machine: 'outdoor', durationSec: 59 * 60, run: { kind: 'long', source: 'timer', stepsDone: 3, stepsTotal: 3, movingSec: 59 * 60 } };
    // Sunday 8 March 2026, 22:56 to 23:55.
    const began = new Date(2026, 2, 8, 22, 56);

    it('a guided run finished late on Sunday and saved on Monday stays in Sunday’s week', async () => {
      for (const savedAt of [new Date(2026, 2, 9, 0, 10), new Date(2026, 2, 9, 7, 30)]) {
        const s = await saveRun(store, { entry, day: null, base: null, forUser: 'local', sessionId: `late-${savedAt.getHours()}`, now: savedAt, startedAt: began });
        expect(s.startedAt).toBe(began.toISOString());
        expect(s.finishedAt).toBe(new Date(2026, 2, 8, 23, 55).toISOString());
        expect(mondayOf(new Date(s.startedAt))).toBe(MON);
      }
      // It was the week of the 9th when Save was pressed at 07:30.
      const old = await saveRun(store, { entry, day: null, base: null, forUser: 'local', sessionId: 'old', now: new Date(2026, 2, 9, 7, 30) });
      expect(mondayOf(new Date(old.startedAt))).toBe('2026-03-09');
    });

    it('does not believe a start in the future, or one more than a week back', async () => {
      const now = new Date(2026, 2, 9, 7, 30);
      for (const odd of [new Date(2026, 2, 9, 8, 0), new Date(2026, 1, 20, 8, 0), new Date(NaN)]) {
        const s = await saveRun(store, { entry, day: null, base: null, forUser: 'local', sessionId: `odd-${ids++}`, now, startedAt: odd });
        expect(s.finishedAt).toBe(now.toISOString());
        expect(new Date(s.startedAt).getTime()).toBe(now.getTime() - 59 * 60 * 1000);
      }
      // And nothing ever ends after the moment it was saved.
      const justNow = await saveRun(store, { entry, day: null, base: null, forUser: 'local', sessionId: 'just', now, startedAt: new Date(now.getTime() - 60_000) });
      expect(new Date(justNow.finishedAt!).getTime()).toBeLessThanOrEqual(now.getTime());
    });

    it('offers today, yesterday and the five days before for a run typed in afterwards', () => {
      // Tuesday 10 March 2026.
      const now = new Date(2026, 2, 10, 20, 15);
      expect(runWhenChoices(now).map((w) => w.label)).toEqual(['Today', 'Yesterday', 'Sun 8', 'Sat 7', 'Fri 6', 'Thu 5', 'Wed 4']);
      expect(manualRunStart(now, 0)).toBeNull();
      expect(manualRunStart(now, 1)).toEqual(new Date(2026, 2, 9, 12, 0));
      expect(manualRunStart(now, 2)).toEqual(new Date(2026, 2, 8, 12, 0));
      // Never a day still to come, and never further back than the week offered.
      expect(manualRunStart(now, -3)).toBeNull();
      expect(manualRunStart(now, 99)).toEqual(new Date(2026, 2, 4, 12, 0));
      expect(manualRunStart(now, 1.5)).toBeNull();
    });

    it('a run typed in on Tuesday for Sunday counts in last week', async () => {
      const now = new Date(2026, 2, 10, 20, 15);
      const typed = entryOf({ ...manualRunForm(null, 'outdoor'), time: '40' });
      const s = await saveRun(store, { entry: typed, day: null, base: null, forUser: 'local', sessionId: 'typed', now, startedAt: manualRunStart(now, 2) });
      expect(mondayOf(new Date(s.startedAt))).toBe(MON);
      expect(new Date(s.finishedAt!)).toEqual(new Date(2026, 2, 8, 12, 40));
      expect(weekRuns([s], MON)).toHaveLength(1);
      // Left on "today", it ends now, as it always did.
      const today = await saveRun(store, { entry: typed, day: null, base: null, forUser: 'local', sessionId: 'today', now, startedAt: manualRunStart(now, 0) });
      expect(today.finishedAt).toBe(now.toISOString());
    });
  });

  describe('moving on to a new week saves the profile before the plan', () => {
    async function weekTwo() {
      await seedWeek7();
      for (const kind of ['long', 'tempo', 'easy'] as const) {
        const { plan } = await load();
        await doRun(kind, dayOfKind(plan, kind)[0].dayOfWeek);
      }
      return load();
    }

    it('in that order', async () => {
      await weekTwo();
      const order: string[] = [];
      const saveProfile = store.saveProfile.bind(store);
      const savePlan = store.savePlan.bind(store);
      jest.spyOn(store, 'saveProfile').mockImplementation(async (...args) => {
        order.push('profile');
        return saveProfile(...args);
      });
      jest.spyOn(store, 'savePlan').mockImplementation(async (...args) => {
        order.push('plan');
        return savePlan(...args);
      });
      await ensureRunWeek(store, at(0, 7, MON, 1));
      expect(order).toEqual(['profile', 'plan']);
    });

    it('so a plan that fails to save never moves the program on twice', async () => {
      const before = await weekTwo();
      const step = before.profile.answers!.runner!.step;
      jest.spyOn(store, 'savePlan').mockRejectedValueOnce(new Error('offline'));
      await expect(ensureRunWeek(store, at(0, 7, MON, 1))).rejects.toThrow('offline');
      // The profile has moved on once; the plan is still last week's.
      let now = await load();
      expect(now.profile.answers!.runner).toMatchObject({ step: step + 1, stepWeek: iso(at(0, 7, MON, 1)) });
      expect(now.plan.weekStart).toBe(MON);
      // The next try only rebuilds the plan.
      const again = await ensureRunWeek(store, at(0, 8, MON, 1));
      expect(again.changed).toBe(true);
      now = await load();
      expect(now.profile.answers!.runner!.step).toBe(step + 1);
      expect(now.plan.weekStart).toBe(iso(at(0, 7, MON, 1)));
      expect(runsOf(now.plan)).toEqual(expect.arrayContaining(planRunWeek(now.profile.answers!.runner!, lifter, at(0, 8, MON, 1)).runs));
    });

    it('and a profile that fails to save leaves both as they were', async () => {
      const before = await weekTwo();
      jest.spyOn(store, 'saveProfile').mockRejectedValueOnce(new Error('offline'));
      const savePlan = jest.spyOn(store, 'savePlan');
      await expect(ensureRunWeek(store, at(0, 7, MON, 1))).rejects.toThrow('offline');
      expect(savePlan).not.toHaveBeenCalled();
      const now = await load();
      expect(now.profile.answers!.runner).toEqual(before.profile.answers!.runner);
      expect(now.plan).toEqual(before.plan);
    });
  });
});

// ---------- 11 ----------

describe('finding 11: one definition of done', () => {
  const p = runner({ step: 6, startedOn: '2026-01-19', stepWeek: MON, longRunDay: 0 });
  const answers: OnboardingAnswers = { ...lifter, runner: p };
  const plan: WeeklyPlan = { ...replaceRuns(buildRulePlan(lifter, at(0, 7)), answers, at(0, 7), []).plan, weekStart: MON };
  const days = runDays(plan);
  const runOf = (d: PlanDay) => d.cardio!.find((c) => c.run)!.run!;
  const nextMonday = at(0, 9, MON, 1);
  /** Ticks on Today and Plan, the tally, the running page and the program, all for the same log. */
  const everyone = (sessions: WorkoutSession[]) => ({
    ticks: days.filter((d) => dayParts(d, sessions, at(6, 21), plan).run).length,
    tally: weekParts(plan, sessions, at(6, 21)).done,
    page: runWeekStatus(plan, sessions, at(6, 21)).done,
    program: lastWeekRuns(sessions, plan, MON, nextMonday, 3, p.startedOn).completed,
    pinned: weekDone(planRunWeek(p, lifter, at(6, 21)).runs, sessions, at(6, 21)).fixed.length,
  });

  it('this week has a tempo run, an easy run and a long run', () => {
    expect(days.map(runOf).map((r) => r.kind).sort()).toEqual(['easy', 'long', 'tempo']);
  });

  it('the ticks, the tally, the running page, the pinned runs and the program all count the same runs', () => {
    const full = days.map((d) => ranOn(at(d.dayOfWeek, 18), runOf(d).kind, d.cardio![0].minutes, { planDayId: d.id }));
    expect(everyone(full)).toEqual({ ticks: 3, tally: 3, page: 3, program: 3, pinned: 3 });
    expect(everyone(full.slice(0, 2))).toEqual({ ticks: 2, tally: 2, page: 2, program: 2, pinned: 2 });
    // Three six-minute runs used to be three ticks and no runs for the program.
    const short = days.map((d) => ranOn(at(d.dayOfWeek, 18), runOf(d).kind, 6, { planDayId: d.id }));
    expect(everyone(short)).toEqual({ ticks: 0, tally: 0, page: 0, program: 0, pinned: 0 });
    // A run done on the guided timer counts by its steps, the same everywhere.
    const timed = days.map((d, i) => ({ ...ranOn(at(d.dayOfWeek, 18), runOf(d).kind, 1), id: `t${i}`, planDayId: d.id, cardio: [guided(runOf(d), 0.7)] }));
    expect(everyone(timed)).toEqual({ ticks: 3, tally: 3, page: 3, program: 3, pinned: 3 });
    const stopped = days.map((d, i) => ({ ...ranOn(at(d.dayOfWeek, 18), runOf(d).kind, 1), id: `u${i}`, planDayId: d.id, cardio: [guided(runOf(d), 0.3)] }));
    expect(everyone(stopped)).toEqual({ ticks: 0, tally: 0, page: 0, program: 0, pinned: 0 });
  });

  it('a run logged but well short is "started": not done, not missing, and still there to do', () => {
    const longDay = days.find((d) => runOf(d).kind === 'long')!;
    const sessions = [ranOn(at(longDay.dayOfWeek, 18), 'long', 12, { planDayId: longDay.id })];
    expect(dayParts(longDay, sessions, at(1), plan)).toEqual({ lifts: null, run: false, runStatus: 'started' });
    expect(weekParts(plan, sessions, at(1))).toEqual({ done: 0, total: 5, started: 1 });
    const status = runWeekStatus(plan, sessions, at(1));
    expect(status).toEqual({ done: 0, planned: 3, started: 1 });
    expect(runWeekStatusLine(status)).toBe('0 of 3 planned runs done · 1 started');
    expect(runWeekStatusLine({ done: 2, planned: 3, started: 0 })).toBe('2 of 3 planned runs done');
    expect(runWeekStatusLine({ done: 1, planned: 1, started: 0 })).toBe('1 of 1 planned run done');
    // Still offered, and placed again with the rest when the week is placed again.
    expect(nextPlannedRun(plan, sessions, at(0, 20))?.day.id).toBe(longDay.id);
    expect(weekDone(planRunWeek(p, lifter, at(1)).runs, sessions, at(1)).rest.map((r) => r.kind)).toContain('long');
    // Finishing it later makes it done, and the start is just history.
    const later = [...sessions, ranOn(at(3, 18), 'long', 59, { planDayId: longDay.id })];
    expect(dayParts(longDay, later, at(4), plan)).toMatchObject({ run: true, runStatus: 'done' });
    expect(runWeekStatus(plan, later, at(4))).toEqual({ done: 1, planned: 3, started: 0 });
  });

  it('a run that was not on the plan can stand in for an easy run, never for the long run or the tempo run', () => {
    expect((['easy', 'run_walk', 'long', 'tempo', 'intervals', 'race'] as const).map((k) => standsFor('free', k))).toEqual([true, true, false, false, false, false]);
    expect(standsFor('long', 'long')).toBe(true);
    expect(standsFor('easy', 'long')).toBe(false);
    // Three free 40-minute jogs: one stands in for the easy run. The long run and the tempo run are still to do.
    const jogs = days.map((d) => ranOn(at(d.dayOfWeek, 18), 'free', 40));
    expect(everyone(jogs)).toEqual({ ticks: 1, tally: 1, page: 1, program: 1, pinned: 1 });
    const last = lastWeekRuns(jogs, plan, MON, nextMonday, 3, p.startedOn);
    expect(last).toMatchObject({ planned: 3, completed: 1, longRunMissed: true });
    // It was 3 of 3 and "advance".
    expect(advanceKind(last)).toBe('repeat');
    const easyDay = days.find((d) => runOf(d).kind === 'easy')!;
    expect(dayParts(easyDay, jogs, at(6, 21), plan).run).toBe(true);
    // A jog much shorter than the easy run does not stand in for it.
    expect(everyone([ranOn(at(5, 18), 'free', 8)])).toEqual({ ticks: 0, tally: 0, page: 0, program: 0, pinned: 0 });
  });

  it('matches each logged run with one planned run and no more', () => {
    const runs = planRunWeek(runner({ runsPerWeek: 4, step: 2 }), adult, at(0, 12)).runs;
    expect(runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'long', 'easy']);
    const logged = runEntries([ranOn(at(1, 18), 'easy', 40), ranOn(at(2, 18), 'easy', 4), ranOn(at(4, 18), 'long', 60)]).reverse();
    const got = matchWeekRuns(runs.map((run) => ({ run })), logged);
    expect(got.map((m) => m.status)).toEqual(['done', 'started', 'done', 'open']);
    // Extra runs never raise the count.
    const many = runEntries([0, 1, 2, 3, 4, 5].map((d) => ranOn(at(d, 18), 'easy', 40))).reverse();
    expect(matchWeekRuns(runs.map((run) => ({ run })), many).filter((m) => m.status === 'done')).toHaveLength(3);
  });
});

// ---------- Regression: the invariants of the reviewer's end-to-end sweep, sampled ----------

describe('a sample of whole programs lived through the real store keeps the invariants', () => {
  /** A small seeded generator, so the sample is the same every run. */
  function rng(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('through blackouts, late opens, cut-short runs and changes of plan', async () => {
    const bad: string[] = [];
    const combos: [RunGoal, RunAbility, 3 | 4, number | null][] = [
      ['first_5k', 'none', 3, null],
      ['5k', 'run_15min', 4, 9],
      ['10k', 'run_30min', 3, null],
      ['10k', 'run_30min', 4, 13],
      ['half', 'run_30min', 3, null],
      ['half', 'run_60min', 4, 20],
    ];
    let seed = 7;
    for (const [goal, ability, runsPerWeek, raceWeeks] of combos) {
      kept.clear();
      store = new LocalStore();
      const R = rng(seed++);
      const pick = <T,>(list: T[]): T => list[Math.floor(R() * list.length)];
      const name = `${goal}/${ability}/${runsPerWeek}/${raceWeeks ?? 'no race'}`;
      const V = (what: string, w: number) => bad.push(`${name} week ${w + 1}: ${what}`);
      const answers: OnboardingAnswers = { ...lifter, trainingDays: [1, 3] };
      await store.saveProfile('Ada', answers);
      await store.savePlan(buildRulePlan(answers, at(0, 7, START)));
      const raceDate = raceWeeks === null ? '' : iso(at(5, 12, START, raceWeeks - 1));
      await saveRunner(store, await load(), { goal, ability, runsPerWeek, longRunDay: 5, raceDate, surface: 'outdoor' }, at(0, 7, START), never);

      let prevHard: number | null = null;
      for (let w = 0; w < 30; w++) {
        const openDow = R() < 0.2 ? pick([1, 3, 5]) : 0;
        const opened = at(openDow, 7, START, w);
        const first = await ensureRunWeek(store, opened);
        if ((await ensureRunWeek(store, opened)).changed) V('moving on to the week was not done once', w);
        let now = await load();
        // Where the runs go depends on the day they are placed on, so "placing again changes nothing" is asked right after a placing.
        const check = (when: Date, what: string, justPlaced: boolean) => {
          const a = now.profile.answers!;
          const ticks = new Map(runDays(now.plan).map((d) => [d.id, dayParts(d, now.sessions, when, now.plan).run]));
          const placed = runDays(now.plan).map((d) => ({ d, run: d.cardio!.find((c) => c.run)!.run!, done: ticks.get(d.id) === true }));
          const hard = placed.filter((x) => isHardRun(x.run.kind));
          for (const x of hard) for (const y of hard) if (y.d.dayOfWeek === x.d.dayOfWeek + 1 && !(x.done && y.done)) V(`${what}: hard runs back to back`, w);
          if (prevHard === 6 && hard.some((x) => x.d.dayOfWeek === 0 && !x.done) && !/back-to-back/.test(runWeekNote(now.plan, a, when, now.sessions) ?? '')) V(`${what}: hard Monday after a hard Sunday, unsaid`, w);
          if (placed.filter((x) => isQualityRun(x.run.kind)).length > 1) V(`${what}: two quality sessions`, w);
          for (const x of placed) if ((a.blackoutDays ?? []).includes(x.d.dayOfWeek) && !x.done && x.run.kind !== 'race') V(`${what}: a run on a blacked-out day`, w);
          if (new Set(placed.map((x) => x.d.dayOfWeek)).size !== placed.length) V(`${what}: two runs on one day`, w);
          for (const x of placed) if (!cleanPlanRun(x.run)) V(`${what}: a run the checks would turn away`, w);
          // Every run of the week is on the plan, done already, or named in the note.
          const program = planRunWeek(a.runner!, a, when).runs;
          const done = weekDone(program, now.sessions, when);
          const missing = program.length - placed.length - (program.length - done.fixed.length - done.rest.length);
          if (missing > 0 && !/no open day left/.test(runWeekNote(now.plan, a, when, now.sessions) ?? '')) V(`${what}: ${missing} run(s) left off with no note`, w);
          // Placing again at the same moment changes nothing, and never loses a done run.
          const again = replaceRuns(now.plan, a, when, now.sessions).plan;
          if (justPlaced && JSON.stringify(again.days) !== JSON.stringify(now.plan.days)) V(`${what}: placing again changed the plan`, w);
          if (runDays(again).filter((d) => dayParts(d, now.sessions, when, again).run).length < placed.filter((x) => x.done).length) V(`${what}: a done run was lost`, w);
          return placed;
        };
        check(opened, 'new week', first.changed);

        // Do the runs up to Wednesday, some cut short, then change something and place the rest again.
        const doDay = async (d: PlanDay) => {
          const run = d.cardio!.find((c) => c.run)!.run!;
          const x = R();
          if (x < 0.12) return;
          const share = x < 0.24 ? 0.3 : 1;
          await saveRun(store, { entry: guided(run, share, pick<Effort>(['easy', 'right', 'right', 'hard'])), day: d, base: null, forUser: 'local', sessionId: `s${ids++}`, now: at(d.dayOfWeek, 19, START, w), startedAt: at(d.dayOfWeek, 18, START, w) });
        };
        for (const d of runDays(now.plan)) if (d.dayOfWeek >= openDow && d.dayOfWeek < 3) await doDay(d);
        now = await load();
        const wed = at(Math.max(3, openDow), 12, START, w);
        const doneBefore = runDays(now.plan).filter((d) => dayParts(d, now.sessions, wed, now.plan).run).map((d) => d.cardio!.find((c) => c.run)!.run!.kind);
        const event = R();
        let placedAgain = false;
        if (event < 0.25) {
          const day = pick([0, 1, 2, 4, 6]);
          const blocked = (now.profile.answers!.blackoutDays ?? []).includes(day);
          const next = blocked ? (now.profile.answers!.blackoutDays ?? []).filter((d) => d !== day) : [...(now.profile.answers!.blackoutDays ?? []), day].sort();
          if (next.length <= 2) {
            const edit = withBlackouts(now.plan, now.profile.answers!, next, wed, now.sessions);
            await store.saveProfile('Ada', edit.answers);
            if (edit.plan) await store.savePlan(edit.plan);
            placedAgain = true;
          }
        } else if (event < 0.4) {
          const edit = withLiftDays(now.plan, now.profile.answers!, pick([[0, 2], [1, 3], [2, 4], [3, 5]]), wed, now.sessions);
          await store.saveProfile('Ada', edit.answers);
          if (edit.plan) await store.savePlan(edit.plan);
          placedAgain = true;
        } else if (event < 0.5) {
          const f = formFromRunner(now.profile.answers!.runner!, now.profile.answers);
          const open = [0, 1, 2, 3, 4, 5, 6].filter((d) => !(now.profile.answers!.blackoutDays ?? []).includes(d));
          placedAgain = await saveRunner(store, now, { ...f, longRunDay: pick(open) }, wed, never).then(
            () => true,
            () => false,
          );
        }
        now = await load();
        if (placedAgain) {
          const after = check(wed, 'after a change', true);
          for (const kind of doneBefore) if (!after.some((x) => x.done && x.run.kind === kind)) V(`a done ${kind} run is no longer done after a change`, w);
          for (const x of after) if (!x.done && x.run.kind !== 'race' && x.d.dayOfWeek < Math.max(3, openDow)) V(`a ${x.run.kind} run still to do was put on a day already gone`, w);
        } else check(wed, 'mid-week', false);
        for (const d of runDays(now.plan)) if (d.dayOfWeek >= Math.max(3, openDow) && !dayParts(d, now.sessions, wed, now.plan).run) await doDay(d);

        now = await load();
        const logged = weekRuns(now.sessions, iso(at(0, 12, START, w)));
        const hardDays = logged.filter((r) => r.kind !== 'free' && isHardRun(r.kind)).map((r) => (new Date(r.at).getDay() + 6) % 7);
        prevHard = hardDays.length ? Math.max(...hardDays) : null;
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });
});
