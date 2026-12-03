// Tests for what the full sweep of the runner module found after the second
// review's fixes. Each block is one finding, reproduced first and then fixed.
// Where a finding is about what someone sees after a tap, the test goes
// through the real on-device store and the same functions the screens call.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { fromForm } from '../cardio';
import { buildBackup, parseImport, withRestoredRunner } from '../data-transfer';
import { buildRulePlan } from '../plan';
import { cleanRunnerProfile, lastWeekRuns, mostRecentWeekMinutes, ranMinutes, restoredRunnerProfile, runEntries } from '../run';
import { manualRunForm, saveRun, timerRunForm, withRunFeel } from '../run-log';
import {
  dayParts,
  ensureRunWeek,
  hasRun,
  lastWeekFor,
  leftOffNote,
  placementNote,
  replaceRuns,
  runToStart,
  runWeekNote,
  weekDone,
  weekHoldNote,
  weekParts,
  withBlackouts,
} from '../run-plan';
import {
  advanceKind,
  advanceRunner,
  furthestStep,
  HALF_PLAN,
  heldToRecent,
  type LastWeekRuns,
  longMinutes,
  placeRuns,
  planRunWeek,
  programWeeks,
  type RunModifiers,
  runnerPace,
  runningMinutes,
  trainingMinutes,
} from '../run-program';
import { start, summarise, totalSeconds } from '../run-timer';
import { editRunnerProfile, formFromRunner, newRunnerProfile, type RunnerForm, runnerWarnings, saveRunner } from '../runner-setup';
import { LocalStore } from '../store';
import { runLib } from '../testing/run-lib';
import { memStore, simulate, type SimOptions } from '../testing/run-sim';
import type { CardioEntry, Effort, OnboardingAnswers, PlanDay, PlanRun, Profile, RunKind, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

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
const spots = (plan: Pick<WeeklyPlan, 'days'>) => runDays(plan).flatMap((d) => d.cardio!.filter((c) => c.run).map((c) => `${d.dayOfWeek}:${c.run!.kind}`));
const dayOfKind = (plan: Pick<WeeklyPlan, 'days'>, kind: RunKind) => runDays(plan).filter((d) => d.cardio!.some((c) => c.run?.kind === kind));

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
function ranOn(when: Date, kind: RunKind | 'free', minutes: number, over: { planDayId?: string | null; plannedMinutes?: number; source?: 'manual' | 'timer' } = {}): WorkoutSession {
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
    cardio: [{ machine: 'outdoor', durationSec: minutes * 60, run: { kind, source: over.source ?? 'manual', effort: 'right', ...(over.plannedMinutes ? { plannedMinutes: over.plannedMinutes } : {}) } }],
  };
}

const good = (n: number, over: Partial<LastWeekRuns> = {}): LastWeekRuns => ({ planned: n, completed: n, efforts: Array.from({ length: n }, () => 'right' as Effort), longRunHard: false, weeksSinceLastRun: 0, easyWeeks: 0, ...over });

function runner(over: Partial<RunnerProfile> = {}): RunnerProfile {
  return { goal: '10k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', startedOn: START, step: 0, stepWeek: START, slow: false, quality: 'all', ...over };
}

const run = (kind: RunKind, minutes = 30): PlanRun => ({ kind, blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: minutes * 60 }] }], week: 1, of: 10 });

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

/** Do one run of a plan day on the guided timer, at `when`. */
async function doRunOn(day: PlanDay, planned: PlanRun, when: Date): Promise<void> {
  await saveRun(store, { entry: guided(planned), day, base: null, forUser: 'local', sessionId: `s${ids++}`, now: new Date(when.getTime() + 3600_000), startedAt: when });
}

beforeEach(() => {
  kept.clear();
  store = new LocalStore();
});

/**
 * Live a program a week at a time doing every run, with the log's own numbers
 * handed to the program the way the app does: the longest run of the last
 * three weeks and the most run in a week over the last four, race day left out.
 */
function liveLogged(first: RunnerProfile, weeks: number, mods: RunModifiers = adult): { p: RunnerProfile; runs: PlanRun[]; minutes: number; phase: string; raceWeek: boolean }[] {
  const out: { p: RunnerProfile; runs: PlanRun[]; minutes: number; phase: string; raceWeek: boolean }[] = [];
  let p = first;
  for (let w = 0; w < weeks; w++) {
    const date = at(0, 12, first.stepWeek, w);
    if (w > 0) {
      const was = out[w - 1].runs;
      const longest = Math.max(0, ...out.slice(-3).flatMap((x) => x.runs.filter((r) => r.kind !== 'race').map(runningMinutes)));
      const most = Math.max(...out.slice(-4).map((x) => x.minutes));
      p = advanceRunner(p, good(was.length, { longestRecentMin: longest || null, mostRecentWeekMin: most }), date, mods);
    }
    const wk = planRunWeek(p, mods, date);
    out.push({ p, runs: wk.runs, minutes: trainingMinutes(wk.runs), phase: wk.phase, raceWeek: wk.raceWeek });
  }
  return out;
}

// ---------- 1: weekly running against what was really run ----------

describe('a week has no more running than about 10% over the most really run in a week lately', () => {
  it('every run done, with a race on the way: no week jumps, the weeks after race day included', () => {
    const bad: string[] = [];
    for (const goal of ['5k', '10k', 'half'] as const) {
      for (const ability of ['run_30min', 'run_60min'] as const) {
        for (const runsPerWeek of [3, 4] as const) {
          for (const raceWeeks of [null, 4, 6, 9, 13, 20]) {
            for (const raceDow of raceWeeks === null ? [5] : [0, 3, 6]) {
              const raceDate = raceWeeks === null ? undefined : iso(at(raceDow, 12, START, raceWeeks));
              const lived = liveLogged(runner({ goal, ability, runsPerWeek, raceDate }), 40);
              // Never held below the plan's first week: the smaller of its 3-run and 4-run first weeks.
              const entry = Math.min(...([3, 4] as const).map((n) => trainingMinutes(planRunWeek(runner({ goal, ability, runsPerWeek: n }), adult, at(0, 12, START)).runs)));
              lived.forEach((wk, w) => {
                if (w === 0) return;
                const most = Math.max(...lived.slice(Math.max(0, w - 4), w).map((x) => x.minutes));
                if (wk.minutes > Math.max(entry, Math.floor(most * 1.1) + 1)) bad.push(`${goal}/${ability}/${runsPerWeek}/race ${raceWeeks ?? 'none'} day ${raceDow} week ${w + 1} (${wk.phase}): ${wk.minutes} min after at most ${most}`);
              });
            }
          }
        }
      }
    }
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it('the reviewer’s example: a 10K raced on a Monday, then building on', () => {
    // Race day is Monday of week 21 for someone who started run/walk from nothing, 4 runs a week.
    const lived = liveLogged(runner({ ability: 'none', runsPerWeek: 4, raceDate: iso(at(0, 12, START, 20)) }), 26);
    const minutes = lived.map((w) => w.minutes);
    // ... 118 in the last full week, the lighter week before the race, race week, the easy week after, and then:
    expect(minutes.slice(18, 22)).toEqual([118, 90, 0, 52]);
    // it was 95 and then straight to 118 in the plan's last building week: 24% more than anything in the four weeks before.
    // Now that week is 103, and the steady weeks after the plan are 95 as before.
    expect(minutes.slice(22, 26)).toEqual([95, 103, 95, 95]);
    // The step still moved on: only the week's minutes are held.
    expect(lived[23].p.step).toBe(lived[22].p.step + 1);
    expect(lived[23].phase).toBe('peak');
  });

  it('a run of thin weeks is not built on as if they had been done in full', () => {
    // Week 6 of the 10K has 96 minutes with 3 runs, and week 7 has 105. Runs were missed for a month: the best of the last four weeks was 90 minutes.
    const p = runner({ step: 5, stepWeek: iso(at(0, 12, START, 5)) });
    const when = at(0, 12, START, 6);
    const last = good(3, { completed: 2, longestRecentMin: 42, mostRecentWeekMin: 90 });
    expect(advanceKind(last)).toBe('advance');
    const next = advanceRunner(p, last, when, adult);
    const runs = planRunWeek(next, adult, when).runs;
    // The program moves on a step, and the week is held to 110% of those 90 minutes instead of the plan's 105.
    expect(next.step).toBe(6);
    expect(trainingMinutes(planRunWeek({ ...next, longCapMin: undefined, easyCapMin: undefined }, adult, when).runs)).toBe(105);
    expect(trainingMinutes(runs)).toBeLessThanOrEqual(99);
    expect(trainingMinutes(runs)).toBeGreaterThanOrEqual(95);
    // A little off the week keeps the tempo run, and the long run and the easy run are both trimmed.
    expect(runs.map((r) => r.kind)).toEqual(['easy', 'tempo', 'long']);
    expect(runs.map(runningMinutes)).toEqual([25, 28, 46]);
    // The hold is for one week: with a full week behind them the plan is back as written.
    const after = advanceRunner(next, good(3, { longestRecentMin: 46, mostRecentWeekMin: 99 }), at(0, 12, START, 7), adult);
    expect(after.easyCapMin).toBeUndefined();
    expect(after.easyWeek).toBeUndefined();
  });

  it('says so on the screen when a week is held, without a word about what was missed', () => {
    const p = runner({ step: 5, stepWeek: iso(at(0, 12, START, 5)) });
    const when = at(0, 12, START, 6);
    const held = advanceRunner(p, good(3, { completed: 2, longestRecentMin: 42, mostRecentWeekMin: 90 }), when, adult);
    const note = weekHoldNote({ ...lifter, runner: held }, when)!;
    expect(note).toBe(
      'This week has about 99 minutes of running where the plan has 105. Val keeps each week close to what you have really been running lately, so nothing jumps. Run these and next week builds from here.',
    );
    expect(note).not.toMatch(/missed|skipped|behind|only did|failed/i);
    // It is part of the week's note on Today and Plan.
    const answers = { ...lifter, runner: held };
    const plan = replaceRuns({ ...buildRulePlan(lifter, when), weekStart: held.stepWeek }, answers, when, []).plan;
    expect(runWeekNote(plan, answers, when, [])).toContain(note);
    // A week as the plan has it says nothing, and neither does a hold of a minute or two.
    const free = advanceRunner(p, good(3, { longestRecentMin: 42, mostRecentWeekMin: 96 }), when, adult);
    expect(weekHoldNote({ ...lifter, runner: free }, when)).toBeNull();
    expect(weekHoldNote({ ...lifter, runner: { ...free, easyCapMin: 27 } }, when)).toBeNull();
    expect(weekHoldNote(lifter, when)).toBeNull();
  });

  it('a week that needs a lot taken off is easy running only', () => {
    const p = runner({ step: 5, stepWeek: iso(at(0, 12, START, 5)) });
    const when = at(0, 12, START, 6);
    const next = advanceRunner(p, good(3, { longestRecentMin: 42, mostRecentWeekMin: 80 }), when, adult);
    const runs = planRunWeek(next, adult, when).runs;
    // 88 minutes is more than 15% under the plan's 105: no tempo run that week.
    expect(next.easyWeek).toBe(true);
    expect(runs.map((r) => r.kind)).toEqual(['easy', 'easy', 'long']);
    expect(runs.map(runningMinutes)).toEqual([23, 23, 41]);
  });

  it('is never held below the goal plan’s first week, never on run/walk, and not at all with nothing logged lately', () => {
    const p = runner({ step: 5, stepWeek: iso(at(0, 12, START, 5)) });
    const when = at(0, 12, START, 6);
    // 20 minutes in the best recent week: the week is the size of the plan's first week (80 minutes with 3 runs), not 22 minutes.
    const thin = planRunWeek(advanceRunner(p, good(3, { mostRecentWeekMin: 20 }), when, adult), adult, when).runs;
    expect(trainingMinutes(planRunWeek(runner(), adult, at(0, 12, START)).runs)).toBe(80);
    expect(thin.map(runningMinutes)).toEqual([21, 21, 37]);
    // No run is ever shorter than 10 minutes, however little was run.
    const four = runner({ ability: 'none', runsPerWeek: 4, step: 30, stepWeek: iso(at(0, 12, START, 30)) });
    const least = planRunWeek(heldToRecent(four, { mostRecentWeekMin: 0 }, at(0, 12, START, 30), adult), adult, at(0, 12, START, 30)).runs;
    expect(Math.min(...least.map(runningMinutes))).toBeGreaterThanOrEqual(10);
    // Run/walk has its own steps.
    const ladder = runner({ ability: 'none', step: 3, stepWeek: iso(at(0, 12, START, 3)) });
    const moved = advanceRunner(ladder, good(3, { mostRecentWeekMin: 5 }), at(0, 12, START, 4), adult);
    expect(moved).toMatchObject({ step: 4 });
    expect(moved.easyCapMin).toBeUndefined();
    // Nothing logged in four weeks is time off, which has its own rule.
    expect(advanceRunner(p, good(3, { mostRecentWeekMin: null }), when, adult).easyCapMin).toBeUndefined();
    expect(heldToRecent(p, { mostRecentWeekMin: null }, when, adult)).toBe(p);
  });

  it('adds up what was really run from the log: four weeks back, race day left out, never more than the run that was planned', () => {
    const now = at(0, 9, MON, 5);
    const week = (w: number, ...runs: WorkoutSession[]) => runs.map((r, i) => ({ ...r, startedAt: at(1 + i, 18, MON, w).toISOString(), finishedAt: at(1 + i, 19, MON, w).toISOString() }));
    const sessions = [
      // Five weeks ago: out of the window.
      ...week(0, ranOn(at(0), 'long', 200)),
      // Four weeks ago: a 40-minute run typed in with its two 5-minute walks (planned 40 in all), and one cut short on the timer after 12 minutes.
      ...week(1, ranOn(at(0), 'easy', 40, { plannedMinutes: 40 }), ranOn(at(0), 'easy', 12, { plannedMinutes: 40, source: 'timer' })),
      // Last week: race day and a short run.
      ...week(4, ranOn(at(0), 'race', 70), ranOn(at(0), 'easy', 15)),
    ];
    const logged = runEntries(sessions);
    expect(logged.map(ranMinutes).sort((a, b) => a - b)).toEqual([0, 2, 15, 30, 200]);
    expect(mostRecentWeekMinutes(sessions, now)).toBe(32);
    expect(lastWeekRuns(sessions, null, iso(at(0, 12, MON, 4)), now).mostRecentWeekMin).toBe(32);
    expect(mostRecentWeekMinutes([], now)).toBeNull();
    // A week with only race day in it is a week with a run in it, and no training minutes.
    expect(mostRecentWeekMinutes(week(4, ranOn(at(0), 'race', 70)), now)).toBe(0);
  });

  it('a run/walk session counts its running, not its walk breaks', () => {
    // The first rung: run 1 minute, walk 2, eight times. 8 minutes of running in a 34 minute session.
    const first = planRunWeek(runner({ ability: 'none' }), adult, at(0)).runs[0];
    expect([runningMinutes(first), totalSeconds(first) / 60]).toEqual([8, 34]);
    const whole: WorkoutSession = { ...ranOn(at(1, 18), 'run_walk', 34), cardio: [guided(first)] };
    const half: WorkoutSession = { ...ranOn(at(3, 18), 'run_walk', 17), cardio: [guided(first, 0.65)] };
    const typed: WorkoutSession = { ...ranOn(at(5, 18), 'run_walk', 34), cardio: [entryOf(manualRunForm({ machine: 'outdoor', name: 'Run and walk', minutes: 34, inclinePct: null, cue: '', run: first }, 'outdoor'))] };
    expect(whole.cardio![0].run).toMatchObject({ plannedMinutes: 34, plannedRunMinutes: 8 });
    expect(runEntries([whole, half, typed]).map((r) => Math.round(ranMinutes(r))).sort((a, b) => a - b)).toEqual([4, 8, 8]);
    // It was 24 minutes a session (the walk breaks counted as running): 72 for the week. It is 20.
    expect(mostRecentWeekMinutes([whole, half, typed], at(0, 9, MON, 1))).toBe(20);
    // A session logged before the running minutes were saved with it counts for a third of its time, the least any rung has.
    expect(Math.round(ranMinutes(runEntries([ranOn(at(1, 18), 'run_walk', 34, { plannedMinutes: 34, source: 'timer' })])[0]))).toBe(8);
  });

  it('a long run typed in by hand counts its running, not the walk at each end', () => {
    const now = at(0, 9, MON, 1);
    // Week 7 of the 10K: a long run of 49 minutes. The form for it starts from its whole length, 59 minutes with the two 5-minute walks.
    const long = planRunWeek(runner({ step: 6 }), adult, at(0)).runs.find((r) => r.kind === 'long')!;
    expect(runningMinutes(long)).toBe(49);
    const typed = entryOf(manualRunForm({ machine: 'outdoor', name: 'Long run', minutes: 59, inclinePct: null, cue: '', run: long }, 'outdoor'));
    expect(typed.durationSec).toBe(59 * 60);
    const session: WorkoutSession = { ...ranOn(at(2, 18), 'long', 59), cardio: [typed] };
    // It was 59, which let next week's long run be 69: twenty minutes more than the long run that was done.
    expect(lastWeekRuns([session], null, MON, now).longestRecentMin).toBe(49);
  });

  it('race day is not counted as the longest recent run', () => {
    const now = at(0, 9, MON, 1);
    const sessions = [ranOn(at(1, 18), 'long', 39, { source: 'timer', plannedMinutes: 49 }), ranOn(at(5, 9), 'race', 80, { source: 'timer' })];
    expect(lastWeekRuns(sessions, null, MON, now).longestRecentMin).toBe(29);
  });

  it('changing the race date part-way through a week does not turn an easy week into a full one', async () => {
    // A 10K runner whose race is behind them: steady, easy weeks at about 80%.
    await store.saveProfile('Ada', lifter);
    await store.savePlan(buildRulePlan(lifter, at(0, 7)));
    await saveRunner(store, await load(), form10k, at(0, 7), never);
    let now = await load();
    const steady: RunnerProfile = { ...now.profile.answers!.runner!, step: 8, peakStep: 8, startedOn: START };
    await store.saveProfile('Ada', { ...now.profile.answers!, runner: steady });
    const was = planRunWeek(steady, lifter, at(0, 7)).runs;
    expect(trainingMinutes(was)).toBe(83);
    // They ran exactly that last week.
    const lastWeek = was.map((r, i) => ranOn(at(i * 2, 18, MON, -1), r.kind, runningMinutes(r)));
    for (const s of lastWeek) await store.saveSession(s);
    now = await load();
    // On Wednesday they sign up for a race in 8 weeks: the week becomes a full building week of the plan again, with a tempo run.
    const form = { ...formFromRunner(steady, lifter), raceDate: iso(at(5, 12, MON, 8)) };
    expect(trainingMinutes(planRunWeek(editRunnerProfile(steady, form, at(2), lifter), lifter, at(2)).runs)).toBe(105);
    await saveRunner(store, now, form, at(2), never);
    now = await load();
    const saved = now.profile.answers!.runner!;
    const week = planRunWeek(saved, lifter, at(2)).runs;
    // Held to 110% of the 83 minutes really run.
    expect(trainingMinutes(week)).toBeLessThanOrEqual(91);
    expect(trainingMinutes(week)).toBeGreaterThanOrEqual(87);
    expect(saved.raceDate).toBe(form.raceDate);
  });
});

describe('time off never moves the runner forward', () => {
  it('stays where a change of runs a week put them when that is further back than the break would', () => {
    // The last week run was step 7. Changing the runs a week then moved the runner back to step 3. Two weeks off is "two weeks back
    // from the last week run", which is step 5: it used to send them from step 3 up to step 5.
    const p = runner({ goal: '5k', runsPerWeek: 4, step: 3, stepWeek: iso(at(0, 12, START, 9)), ran: { week: iso(at(0, 12, START, 8)), step: 7, minutes: 130, long: 60 } });
    const off = (weeks: number): LastWeekRuns => ({ planned: 4, completed: 0, efforts: [], longRunHard: false, weeksSinceLastRun: weeks, easyWeeks: 0 });
    const two = advanceRunner(p, off(2), at(0, 12, START, 11), adult);
    expect(two.step).toBe(3);
    expect(two.easyWeek).toBe(true);
    // Without that, two weeks off is still two weeks back.
    expect(advanceRunner({ ...p, step: 7 }, off(2), at(0, 12, START, 11), adult).step).toBe(5);
  });
});

// ---------- 1 (race day) ----------

describe('race day is held to what was really run lately as well as to what the plan built', () => {
  const raceDate = iso(at(5, 12, START, 9));
  const inRaceWeek = (over: Partial<RunnerProfile>) => planRunWeek(runner({ step: 8, stepWeek: iso(at(0, 12, START, 9)), raceDate, ...over }), adult, at(0, 12, START, 9));

  it('is one run without stopping when the long runs were done', () => {
    const wk = inRaceWeek({ recentLongMin: 49 });
    expect(wk.raceWeek).toBe(true);
    expect(wk.raceUnready).toBe(false);
    expect(wk.runs.find((r) => r.kind === 'race')!.blocks[1]).toEqual({ reps: 1, steps: [{ kind: 'run', seconds: 70 * 60 }] });
    // Nothing written down (a profile from before, or nothing logged) leaves race day as the plan has it.
    expect(inRaceWeek({}).runs).toEqual(wk.runs);
  });

  it('is run/walk, and says so, when the longest run of the last three weeks is under half of it', () => {
    // The plan built to a 49 minute long run, but the longest run really done lately was 30 minutes: a 70 minute race is more than twice that.
    const wk = inRaceWeek({ recentLongMin: 30 });
    expect(wk.raceUnready).toBe(true);
    const race = wk.runs.find((r) => r.kind === 'race')!;
    expect(race.blocks[1].steps.map((s) => s.kind)).toEqual(['run', 'walk']);
    expect(runningMinutes(race)).toBeLessThanOrEqual(60);
  });

  it('is written down each time the program moves on, from the log', () => {
    const p = runner({ step: 3, stepWeek: iso(at(0, 12, START, 3)) });
    expect(advanceRunner(p, good(3, { longestRecentMin: 41.6 }), at(0, 12, START, 4), adult).recentLongMin).toBe(42);
    expect(advanceRunner({ ...p, recentLongMin: 42 }, good(3, { longestRecentMin: null }), at(0, 12, START, 4), adult).recentLongMin).toBeUndefined();
    expect(cleanRunnerProfile({ ...p, recentLongMin: 42 }, at(0, 12, START, 4))?.recentLongMin).toBe(42);
    expect(cleanRunnerProfile({ ...p, recentLongMin: -3 }, at(0, 12, START, 4))?.recentLongMin).toBeUndefined();
  });
});

// ---------- 2: a done run never comes off the week ----------

describe('two runs done on the same day both stay on the week', () => {
  it('placing the week again keeps both, and the tally does not go back', async () => {
    await seedWeek7();
    let now = await load();
    expect(spots(now.plan)).toEqual(['0:long', '2:tempo', '5:easy']);
    // Tuesday: the long run (a day late) in the morning and Saturday's easy run in the evening.
    const long = dayOfKind(now.plan, 'long')[0];
    const easy = dayOfKind(now.plan, 'easy')[0];
    await doRunOn(long, long.cardio![0].run!, at(1, 7));
    await doRunOn(easy, easy.cardio![0].run!, at(1, 18));
    now = await load();
    expect(weekParts(now.plan, now.sessions, at(1, 21))).toMatchObject({ done: 2, total: 5 });

    // Wednesday: Saturday is blacked out on the Plan tab, which places the week again.
    const edit = withBlackouts(now.plan, now.profile.answers!, [5], at(2), now.sessions);
    await store.saveProfile('Ada', edit.answers);
    if (edit.plan) await store.savePlan(edit.plan);
    now = await load();

    // Both done runs are on Tuesday, where they were done. It was only the long run: the easy run came off the week and the tally fell to 1.
    expect(spots(now.plan).sort()).toEqual(['1:easy', '1:long', '6:tempo']);
    expect(weekParts(now.plan, now.sessions, at(2))).toMatchObject({ done: 2, total: 5 });
    const tuesday = now.plan.days.find((d) => d.dayOfWeek === 1)!;
    expect(dayParts(tuesday, now.sessions, at(2), now.plan)).toMatchObject({ run: true, runStatus: 'done', runs: ['done', 'done'] });
    // Nothing is missing, so nothing is said to be left off, and every logged run is still in the history.
    expect(runWeekNote(now.plan, now.profile.answers, at(2), now.sessions) ?? '').not.toMatch(/Left off/);
    expect(runEntries(now.sessions)).toHaveLength(2);
    // Placing again changes nothing.
    expect(replaceRuns(now.plan, now.profile.answers, at(2), now.sessions).plan.days).toEqual(now.plan.days);
  });

  it('weekDone pins every done run, and placeRuns keeps them all', () => {
    const runs = [run('easy'), run('tempo'), run('long', 50)];
    const sessions = [ranOn(at(1, 7), 'long', 50), ranOn(at(1, 18), 'easy', 30)];
    const done = weekDone(runs, sessions, at(2));
    expect(done.fixed.map((f) => `${f.dayOfWeek}:${f.run.kind}`).sort()).toEqual(['1:easy', '1:long']);
    expect(done.rest.map((r) => r.kind)).toEqual(['tempo']);
    const placed = placeRuns([], done.rest, [], 0, { done: done.fixed, earliest: 2 });
    expect(placed.placed.map((p) => `${p.dayOfWeek}:${p.run.kind}`).sort()).toEqual(['1:easy', '1:long', '3:tempo']);
    expect(placed.unplaced).toEqual([]);
  });

  it('a run done on race day itself stays there next to the race', () => {
    const placed = placeRuns([], [run('race', 70)], [], 5, { raceDay: 5, done: [{ run: run('easy', 15), dayOfWeek: 5 }], earliest: 5 });
    expect(placed.placed.map((p) => `${p.dayOfWeek}:${p.run.kind}`)).toEqual(['5:easy', '5:race']);
  });

  it('each run has its own tick, and Start run opens the one still to do', () => {
    const easy = run('easy', 15);
    const race = run('race', 70);
    const day: PlanDay = { id: 'day-5', dayOfWeek: 5, title: 'Race day', exercises: [], cardio: [easy, race].map((r) => ({ machine: 'outdoor' as const, name: 'Run', minutes: runningMinutes(r) + 10, inclinePct: null, cue: '', run: r })) };
    const plan = { days: [day] };
    const sessions = [ranOn(at(5, 7), 'easy', 15, { planDayId: 'day-5' })];
    expect(dayParts(day, sessions, at(5, 8), plan)).toMatchObject({ run: false, runStatus: 'open', runs: ['done', 'open'] });
    expect(weekParts(plan, sessions, at(5, 8))).toEqual({ done: 1, total: 2, started: 0 });
    expect(runToStart(day, plan, sessions, at(5, 8))?.run?.kind).toBe('race');
    expect(runToStart(day, plan, [], at(5, 8))?.run?.kind).toBe('easy');
    expect(runToStart({ ...day, cardio: [] }, plan, [], at(5, 8))).toBeNull();
  });
});

// ---------- 5: a week placed part-way through ----------

describe('a week set out part-way through uses every day that fits before leaving a run off', () => {
  it('finds the layout that fits all four runs on Wednesday (it left one off to keep the long run on its day)', () => {
    // No lifts, long run on Friday, first opened on Wednesday. Wednesday, Thursday, Saturday and Sunday take all four runs
    // without three days running; keeping the long run on Friday does not.
    const runs = [run('easy', 20), run('easy', 20), run('long', 30), run('easy', 20)];
    const placed = placeRuns([], runs, [], 4, { earliest: 2 });
    expect(placed.unplaced).toEqual([]);
    expect(placed.leftOff).toBeNull();
    expect(placed.placed.map((p) => p.dayOfWeek)).toEqual([2, 3, 5, 6]);
    // The long run gives up its day, and the note says so.
    expect(placed.placed.find((p) => p.run.kind === 'long')!.dayOfWeek).not.toBe(4);
    expect(placed.compromises).toContain('long_run_day');
  });

  it('lays a week that is busy from the start out the way it always is', () => {
    // Lifts Tue, Wed, Thu, Sat and Sun; Tuesday blacked out; long run on Friday. Set out on Monday the runs are Wed, Thu, Fri and Sun,
    // which keeps Monday off. Set out on Wednesday they are the same, and no run is left off for being three days running.
    const lifts = [1, 2, 3, 5, 6].map((dayOfWeek) => ({ dayOfWeek }));
    const runs = [run('easy', 20), run('easy', 20), run('long', 30), run('easy', 20)];
    const monday = placeRuns(lifts, runs, [1], 4, {});
    expect(monday.placed.map((p) => p.dayOfWeek)).toEqual([2, 3, 4, 6]);
    const wednesday = placeRuns(lifts, runs, [1], 4, { earliest: 2 });
    expect(wednesday.unplaced).toEqual([]);
    expect(wednesday.placed.map((p) => `${p.dayOfWeek}:${p.run.kind}`)).toEqual(monday.placed.map((p) => `${p.dayOfWeek}:${p.run.kind}`));
  });

  it('blacking out a day on Tuesday with five days left still fits every run', () => {
    // Monday's easy run is done. Thursday is blacked out on Tuesday: the tempo, the long run and the other easy run all still have a day.
    const done = [{ run: run('easy', 22), dayOfWeek: 0 }];
    const placed = placeRuns([{ dayOfWeek: 2 }], [run('tempo', 22), run('long', 42), run('easy', 22)], [3], 5, { done, earliest: 1 });
    expect(placed.unplaced).toEqual([]);
    expect(placed.placed).toHaveLength(4);
    expect(placed.placed.every((p) => p.dayOfWeek !== 3)).toBe(true);
  });

  it('a week that has three run days in a row anyway may have them part-way through too', () => {
    // Only Monday to Thursday are open, so four runs are on four days running whenever the week is set out.
    const runs = [run('easy'), run('easy'), run('long', 40), run('easy')];
    expect(placeRuns([], runs, [4, 5, 6], 2, {}).placed.map((p) => p.dayOfWeek)).toEqual([0, 1, 2, 3]);
    // Monday's run is done. Set out again on Tuesday, the other three still go on Tuesday, Wednesday and Thursday.
    const tuesday = placeRuns([], runs.slice(1), [4, 5, 6], 2, { done: [{ run: runs[0], dayOfWeek: 0 }], earliest: 1 });
    expect(tuesday.unplaced).toEqual([]);
    expect(tuesday.placed.map((p) => p.dayOfWeek)).toEqual([0, 1, 2, 3]);
  });

  it('still never stacks the runs up at the end of a week it would have spread out', () => {
    // First opened on Friday: three runs do not go on Friday, Saturday and Sunday.
    const friday = placeRuns([], [run('easy'), run('tempo'), run('long', 40)], [], 5, { earliest: 4 });
    expect(friday.placed).toHaveLength(2);
    expect(friday.unplaced.map((r) => r.kind)).toEqual(['easy']);
    expect(friday.leftOff).toBe('week_under_way');
    // And a week with too few open days from the start says that instead.
    const tight = placeRuns([], [run('easy'), run('easy'), run('long', 40)], [0, 1, 2, 3, 4], 5, {});
    expect(tight.unplaced).toHaveLength(1);
    expect(tight.leftOff).toBe('no_open_day');
  });
});

describe('a run the app left off the week is never held against the runner', () => {
  it('opening the app on Friday and doing both runs it offers moves the program on', async () => {
    await seedWeek7();
    // Not opened again until the Friday of the next week.
    const friday = at(4, 9, MON, 1);
    const rolled = await ensureRunWeek(store, friday);
    const plan = rolled.plan!;
    expect(spots(plan)).toHaveLength(2);
    const step = rolled.profile!.answers!.runner!.step;
    // Both runs on the plan are done.
    for (const d of runDays(plan)) await doRunOn(d, d.cardio!.find((c) => c.run)!.run!, at(d.dayOfWeek, 17, MON, 1));
    let now = await load();
    const last = lastWeekFor(now.profile.answers!.runner!, now.plan, now.sessions, at(0, 7, MON, 2));
    // Two were offered and two were done. It was "3 planned, 2 done" before, and with the long run among the two left off, "repeat".
    expect(last).toMatchObject({ planned: 2, completed: 2, longRunMissed: false });
    expect(advanceKind(last)).toBe('advance');
    await ensureRunWeek(store, at(0, 7, MON, 2));
    now = await load();
    expect(now.profile.answers!.runner!.step).toBe(step + 1);
  });

  it('a long run that was never on the plan is not a missed long run', () => {
    // Only the easy run got a day. It was done.
    const plan: WeeklyPlan = { weekStart: MON, source: 'rules', rationale: '', days: [{ id: 'day-6', dayOfWeek: 6, title: 'Easy run', exercises: [], cardio: [{ machine: 'outdoor', name: 'Easy run', minutes: 40, inclinePct: null, cue: '', run: run('easy') }] }] };
    const sessions = [ranOn(at(6, 9), 'easy', 30, { planDayId: 'day-6' })];
    const last = lastWeekFor(runner({ stepWeek: MON }), plan, sessions, at(0, 9, MON, 1));
    expect(last).toMatchObject({ planned: 1, completed: 1, longRunMissed: false });
    expect(advanceKind(last)).toBe('advance');
    // A long run that was on the plan and not done is still a missed long run.
    const withLong: WeeklyPlan = { ...plan, days: [...plan.days, { id: 'day-5', dayOfWeek: 5, title: 'Long run', exercises: [], cardio: [{ machine: 'outdoor', name: 'Long run', minutes: 50, inclinePct: null, cue: '', run: run('long', 40) }] }] };
    expect(lastWeekFor(runner({ stepWeek: MON }), withLong, sessions, at(0, 9, MON, 1))).toMatchObject({ planned: 2, completed: 1, longRunMissed: true });
  });

  it('says which run was left off and why, and that it does not count as missed', async () => {
    expect(leftOffNote([run('easy')], 'week_under_way')).toBe(
      'Left off this week: one easy run. The week was already part-way through when its runs were set out, and Val does not squeeze runs into the days that are left. It does not count as missed.',
    );
    expect(leftOffNote([run('easy'), run('long'), run('easy')], 'no_open_day')).toBe('Left off this week: 2 easy runs and your long run. There was no open day for them this week. They do not count as missed.');
    expect(leftOffNote([run('run_walk'), run('tempo'), run('intervals')], 'week_under_way')).toMatch(/^Left off this week: one run\/walk session, your tempo run and your interval run\. /);
    expect(leftOffNote([], 'week_under_way')).toBeNull();
    // Nothing in it blames the runner.
    for (const why of ['week_under_way', 'no_open_day'] as const) expect(leftOffNote([run('easy')], why)).not.toMatch(/you missed|you did not|too late|failed|should have/i);
    expect(placementNote({ unplaced: [run('long')], leftOff: 'week_under_way', compromises: [] })).toMatch(/^Left off this week: your long run\. The week was already part-way through/);

    // What the screens show for a week first opened on Friday, and again later in that week.
    await seedWeek7();
    const friday = at(4, 9, MON, 1);
    const rolled = await ensureRunWeek(store, friday);
    const now = await load();
    const note = runWeekNote(rolled.plan!, now.profile.answers, friday, now.sessions)!;
    expect(note).toMatch(/^Left off this week: one easy run\. The week was already part-way through when its runs were set out/);
    expect(runWeekNote(rolled.plan!, now.profile.answers, at(5, 9, MON, 1), now.sessions)).toMatch(/^Left off this week: one easy run\. The week was already part-way through/);
  });
});

// ---------- 7: no rest day ----------

describe('a race week with no day off is flagged when the running plan is set up', () => {
  // Lifts Tuesday and Thursday to Sunday: Monday and Wednesday are the only days off.
  const busy: OnboardingAnswers = { ...lifter, daysPerWeek: 5, trainingDays: [1, 3, 4, 5, 6] };
  const today = at(0, 9, START);
  // Race day on a Wednesday, six weeks out.
  const form: RunnerForm = { goal: '5k', ability: 'run_30min', runsPerWeek: 3, longRunDay: 0, raceDate: iso(at(2, 12, START, 6)), surface: 'outdoor' };

  it('says so before saving, because in race week the short run can only go on Monday', () => {
    const plan = buildRulePlan(busy, today);
    const warnings = runnerWarnings(form, busy, plan, today);
    expect(warnings.join(' ')).toMatch(/Race week \(race day is Wednesday, February 18\) would have no day without a run or a lift with your lifting days as they are\./);
    // The week itself says it too, when it comes.
    const p = { ...newRunnerProfile(form, today, busy), step: 5, stepWeek: iso(at(0, 12, START, 6)) };
    const raceWeek = replaceRuns({ ...plan, weekStart: p.stepWeek }, { ...busy, runner: p }, at(0, 9, START, 6), []);
    expect(placementNote(raceWeek)).toMatch(/This week has no day without a run or a lift\./);
  });

  it('says nothing when race week has a day off, or there is no race', () => {
    const plan = buildRulePlan(lifter, today);
    expect(runnerWarnings(form, lifter, plan, today).join(' ')).not.toMatch(/Race week/);
    expect(runnerWarnings({ ...form, raceDate: '' }, busy, buildRulePlan(busy, today), today).join(' ')).not.toMatch(/Race week/);
  });
});

// ---------- 8: a backup brings back the program the app left ----------

describe('a backup restores every state the app itself can leave a running profile in', () => {
  const now = at(0, 12, START, 30);
  const finished = runner({ step: 8, peakStep: 8, stepWeek: iso(at(0, 12, START, 30)) });

  it('keeps a finished runner with no race date who took time off and sits below where the program ended', () => {
    // Finished the 10K plan (step 8 is its last building week), then 3 weeks off: back two weeks, easy running only.
    let p = advanceRunner(finished, good(3, { longestRecentMin: 55 }), at(0, 12, START, 31), adult);
    p = advanceRunner(p, { planned: 3, completed: 0, efforts: [], longRunHard: false, weeksSinceLastRun: 3, easyWeeks: 0 }, at(0, 12, START, 34), adult);
    expect(p).toMatchObject({ step: 6, peakStep: 8, easyWeek: true });
    // It was started again from week 1.
    expect(restoredRunnerProfile(p, adult, at(2, 12, START, 34))).toEqual(p);
  });

  it('keeps the week after a race week with no date, and a runner who cut back to fewer runs', () => {
    // The 10K with no race date: 10 weeks, race week is step 9, and the week after it the runner is at step 8 with the race week written down as last run.
    const raceWeek = runner({ step: 9, stepWeek: iso(at(0, 12, START, 9)) });
    const after = advanceRunner(raceWeek, good(3, { longestRecentMin: 49 }), at(0, 12, START, 10), adult);
    expect(after).toMatchObject({ step: 8, peakStep: 8, afterRace: true, ran: { step: 9 } });
    expect(restoredRunnerProfile(after, adult, at(1, 12, START, 10))).toEqual(after);
    // Going from 4 runs to 3 can move the step back while the last week run stays where it was.
    const cut = runner({ runsPerWeek: 3, step: 4, stepWeek: iso(at(0, 12, START, 6)), ran: { week: iso(at(0, 12, START, 5)), step: 6, minutes: 108, long: 48 } });
    expect(restoredRunnerProfile(cut, adult, at(1, 12, START, 6))).toEqual(cut);
  });

  it('keeps a runner sent back to run/walk by a long break, with where the program ended counted in the new weeks', () => {
    const back = advanceRunner({ ...finished, ran: { week: iso(at(0, 12, START, 30)), step: 8, minutes: 92, long: 39 } }, { planned: 3, completed: 0, efforts: [], longRunHard: false, weeksSinceLastRun: 9, easyWeeks: 0 }, at(0, 12, START, 40), adult);
    expect(back.entryRung).toBeDefined();
    expect(back.step).toBe(0);
    expect(restoredRunnerProfile(back, adult, at(1, 12, START, 40))).toEqual(back);
  });

  it('still starts the program again for the states the reviewer planted', () => {
    const again = (p: RunnerProfile, mods: RunModifiers, when: Date) => restoredRunnerProfile(p, mods, when);
    // "The program is over" in week 1 with no race behind it.
    const week1 = runner({ step: 0, peakStep: 0 });
    expect(again(week1, adult, at(2, 12, START))).toEqual({ goal: '10k', ability: 'run_30min', runsPerWeek: 3, surface: 'outdoor', startedOn: START, step: 0, stepWeek: START, slow: false, quality: 'all' });
    expect(again(week1, adult, at(2, 12, START)).peakStep).toBeUndefined();
    // Further on than the program can have got since it started: step 8 two weeks in, or at the end of the program in week 1.
    expect(furthestStep(0)).toBe(1);
    expect(furthestStep(2)).toBe(4);
    expect(again(runner({ step: 8, stepWeek: iso(at(0, 12, START, 2)) }), adult, at(2, 12, START, 2))).toMatchObject({ step: 0, startedOn: iso(at(0, 12, START, 2)) });
    expect(again(runner({ step: 8, peakStep: 8 }), adult, at(2, 12, START)).peakStep).toBeUndefined();
    expect(again(runner({ step: 200, stepWeek: iso(at(0, 12, START, 30)) }), adult, now).step).toBe(0);
    // A last week run, or a break counted from, further on than the program can have got.
    expect(again(runner({ step: 1, stepWeek: iso(at(0, 12, START, 2)), ran: { week: iso(at(0, 12, START, 1)), step: 20, minutes: 400, long: 120 } }), adult, at(2, 12, START, 2)).ran).toBeUndefined();
    expect(again(runner({ step: 1, stepWeek: iso(at(0, 12, START, 2)), off: { from: 20, weeks: 2 } }), adult, at(2, 12, START, 2)).off).toBeUndefined();
    // A program that is over further on than it can have got, or below the week the runner is on.
    expect(again({ ...finished, peakStep: 60 }, adult, now).peakStep).toBeUndefined();
    expect(again({ ...finished, step: 8, peakStep: 3 }, adult, now).peakStep).toBeUndefined();
    // With a race date far off the step counts weeks past the length of the plan, and that is kept.
    const far = runner({ goal: '5k', step: 14, stepWeek: iso(at(0, 12, START, 14)), raceDate: iso(at(5, 12, START, 20)) });
    expect(programWeeks(far, adult, now)).toBe(8);
    expect(again(far, adult, at(2, 12, START, 14))).toEqual(far);
    // The pace and the sessions are never taken from the file: 60 years old with sore knees is the slower pace, tempo only.
    const older: RunModifiers = { birthYear: 1966, limitations: ['knees'] };
    expect(again(runner({ step: 3, stepWeek: iso(at(0, 12, START, 3)), slow: false, quality: 'all' }), older, at(2, 12, START, 3))).toMatchObject({ step: 3, slow: true, quality: 'tempo' });
  });

  it('property: at any point in a simulated program, backup then restore gives back the same running profile', async () => {
    const L = runLib();
    const bad: string[] = [];
    let checked = 0;
    let careful = 0;
    const programs: Partial<SimOptions>[] = [];
    let seed = 500;
    for (const goal of ['first_5k', '5k', '10k', 'half']) {
      for (const [ability, rpw, raceWeeks] of [['none', 3, null], ['run_15min', 4, 9], ['run_30min', 3, 4], ['run_30min', 4, null], ['run_60min', 3, 13]] as const) {
        for (const pattern of ['perfect', 'struggling', 'random'] as const) {
          for (const mod of pattern === 'random' ? (['normal', 'age60'] as const) : (['normal'] as const)) programs.push({ goal, ability, rpw, raceWeeks, pattern, mod, seed: seed++ });
        }
      }
    }
    for (const o of programs) {
      const opts: SimOptions = { raceDow: 5, weeks: 40, start: START, ...o } as SimOptions;
      // Time off in the middle of some of them, so stepping back and starting again on run/walk are covered.
      if (opts.seed % 3 === 0) Object.assign(opts, { offAt: 12 + (opts.seed % 9), offWeeks: 2 + (opts.seed % 7), openEvery: opts.seed % 2 === 0 });
      opts.eachWeek = (saved, when) => {
        const original: RunnerProfile | null = saved.runner;
        if (!original) return;
        checked++;
        // Out to a backup file and back in, onto an account with the same person and no running plan.
        const text = JSON.stringify(buildBackup({ profile: saved.profile, plan: saved.plan, sessions: saved.sessions }, when));
        const parsed = parseImport(text, { userId: 'local', unit: 'lb', now: when });
        const restored = withRestoredRunner({ ...saved.answers, runner: null }, parsed.runner, when)?.runner;
        // The person's profile may have changed since the program started (the simulator edits birth years and sore knees).
        // When it now calls for MORE care than the program was started with, the restored program is the more careful one, by design.
        const called = runnerPace(saved.answers, new Date(`${original.startedOn}T12:00:00`));
        const rank = (q: RunnerProfile['quality']) => (q === 'none' ? 0 : q === 'tempo' ? 1 : 2);
        if ((called.slow && !original.slow) || rank(called.quality) < rank(original.quality)) {
          careful++;
          if (!restored || (called.slow && !restored.slow) || rank(restored.quality) > rank(called.quality)) bad.push(`${opts.seed} ${iso(when)}: restored less careful than the profile calls for`);
          return;
        }
        if (JSON.stringify(restored) !== JSON.stringify(cleanRunnerProfile(original, when))) {
          bad.push(`${opts.goal}/${opts.ability}/${opts.rpw}/${opts.pattern}/seed${opts.seed} ${iso(when)}: ${JSON.stringify(original)} came back as ${JSON.stringify(restored)}`);
        }
      };
      await simulate(L, () => memStore(L), opts, () => undefined);
    }
    expect(bad.slice(0, 8)).toEqual([]);
    expect(checked - careful).toBeGreaterThan(1500);
  });
});

// ---------- 10: the half-marathon plan cannot be changed from outside ----------

describe('the half-marathon plan is a constant', () => {
  it('cannot be changed, and a test lays a program out with its own instead', () => {
    expect(Object.isFrozen(HALF_PLAN)).toBe(true);
    expect(() => Object.assign(HALF_PLAN, { weeks: 12 })).toThrow();
    const half = runner({ goal: 'half' });
    expect(programWeeks(half, adult, at(0, 12, START))).toBe(24);
    expect(programWeeks(half, adult, at(0, 12, START), { half: { ...HALF_PLAN, weeks: 12 } })).toBe(12);
    // The injected plan reaches the week as planned, and the app's own is untouched by it.
    expect(planRunWeek(half, adult, at(0, 12, START), { half: { ...HALF_PLAN, weeks: 12 } }).baseOnly).toBe(true);
    expect(planRunWeek(half, adult, at(0, 12, START)).baseOnly).toBe(false);
    expect(longMinutes(planRunWeek(half, adult, at(0, 12, START)).runs)).toBe(30);
  });
});
