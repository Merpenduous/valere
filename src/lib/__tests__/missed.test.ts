import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { cleanBackupPlan } from '../data-transfer';
import { dateInWeek, daysBetween } from '../days';
import { loadSkipped, missedDay, skipDay, skippedKey } from '../missed';
import { buildRulePlan, moveDays, replaceExercise, withRuleCardio } from '../plan';
import { ensureRunWeek, withLiftDays } from '../run-plan';
import { runnerPlan, stopRunnerPlan } from '../runner-setup';
import type { CardioEntry, OnboardingAnswers, PlanDay, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
let broken = false;
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (broken) throw new Error('full');
      kept.set(k, v);
    },
    removeItem: (k: string) => void kept.delete(k),
  },
});
beforeEach(() => {
  kept.clear();
  broken = false;
});

// Monday 23 November 2026 starts the week.
const WEEK = '2026-11-23';
const on = (dow: number, hour = 9, minute = 0) => new Date(2026, 10, 23 + dow, hour, minute);
const [MON, TUE, WED, THU, FRI, SAT, SUN] = [0, 1, 2, 3, 4, 5, 6];

const lifts = (dow: number, extra: Partial<PlanDay> = {}): PlanDay => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title: `Full body ${dow}`,
  exercises: [{ name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' }],
  ...extra,
});
const aRun = { machine: 'outdoor' as const, name: 'Easy run', minutes: 30, cue: '', run: { kind: 'easy' as const, blocks: [{ reps: 1, steps: [{ kind: 'run' as const, seconds: 1800 }] }], week: 1, of: 8 } };
/** A three-day plan (Monday, Wednesday, Friday) that has been going for a while. */
const plan = (days: PlanDay[] = [lifts(MON), lifts(WED), lifts(FRI)], extra: Partial<WeeklyPlan> = {}): WeeklyPlan => ({
  weekStart: '2026-10-05',
  startedOn: new Date(2026, 9, 5, 12, 0).toISOString(),
  rationale: '',
  source: 'rules',
  days,
  ...extra,
});

let n = 0;
function did(when: Date, dayId: string | null, opts: { sets?: boolean; cardio?: CardioEntry[]; finished?: boolean } = {}): WorkoutSession {
  const at = when.toISOString();
  return {
    id: `s${n++}`,
    userId: 'u',
    loggedBy: 'u',
    planDayId: dayId,
    title: 'W',
    startedAt: at,
    finishedAt: opts.finished === false ? null : at,
    sets: opts.sets === false ? [] : [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10 }],
    cardio: opts.cardio,
  };
}
/** They trained as planned the week before. */
const lastWeek = [did(on(MON - 7), 'day-0'), did(on(WED - 7), 'day-2'), did(on(FRI - 7), 'day-4')];
const missed = (now: Date, sessions: WorkoutSession[] = lastWeek, p = plan(), extra = {}) => missedDay({ plan: p, sessions, now, ...extra })?.id ?? null;

describe('counting days', () => {
  it('goes by the calendar, across a clock change and a year end', () => {
    expect(daysBetween(new Date(2026, 9, 31, 23, 59), new Date(2026, 10, 2, 0, 1))).toBe(2);
    expect(daysBetween(new Date(2027, 2, 13, 23, 0), new Date(2027, 2, 14, 23, 0))).toBe(1);
    expect(daysBetween(new Date(2026, 11, 31, 22, 0), new Date(2027, 0, 1, 1, 0))).toBe(1);
    expect(daysBetween(on(TUE), on(MON))).toBe(-1);
    // Sunday belongs to the week that began the Monday before.
    expect(dateInWeek(MON, on(SUN, 23))).toEqual(new Date(2026, 10, 23));
    expect(dateInWeek(SUN, on(MON, 0))).toEqual(new Date(2026, 10, 29));
    // The week the US clocks go back in.
    expect(dateInWeek(SUN, new Date(2026, 9, 28))).toEqual(new Date(2026, 10, 1));
  });
});

describe('a missed workout', () => {
  it('is an earlier lifting day this week with nothing finished for it', () => {
    expect(missed(on(MON, 23))).toBeNull();
    expect(missed(on(TUE, 0, 5))).toBe('day-0');
    expect(missed(on(WED))).toBe('day-0');
    expect(missed(on(TUE), [...lastWeek, did(on(MON), 'day-0')])).toBeNull();
    // Started and never finished is not done.
    expect(missed(on(TUE), [...lastWeek, did(on(MON), 'day-0', { finished: false })])).toBe('day-0');
  });

  it('is done once it is done on a later day, or was done early', () => {
    const caughtUp = [...lastWeek, did(on(TUE), 'day-0')];
    expect(missed(on(TUE, 20), caughtUp)).toBeNull();
    expect(missed(on(WED), caughtUp)).toBeNull();
    // Wednesday's done on Tuesday, seen on Thursday: only Monday is left.
    expect(missed(on(THU), [...lastWeek, did(on(TUE), 'day-2')])).toBe('day-0');
  });

  it('offers only the latest one', () => {
    expect(missed(on(SAT))).toBe('day-4');
    expect(missed(on(THU))).toBe('day-2');
  });

  it('lasts through Sunday and is gone on Monday', () => {
    const p = plan([lifts(SAT)]);
    expect(missed(on(SUN, 23, 59), lastWeek, p)).toBe('day-5');
    expect(missed(on(MON + 7, 0, 0), lastWeek, p)).toBeNull();
    // A Sunday workout is never "earlier this week" on any day of its own week.
    expect(missed(on(SUN, 23), lastWeek, plan([lifts(SUN)]))).toBeNull();
    expect(missed(on(MON + 7), lastWeek, plan([lifts(SUN)]))).toBeNull();
  });

  it('works in the weeks the clocks change', () => {
    // 1 November 2026 and 14 March 2027 are Sundays: Saturday's workout, seen on the Sunday.
    for (const sunday of [new Date(2026, 10, 1, 1, 30), new Date(2027, 2, 14, 3, 30)]) {
      expect(missedDay({ plan: plan([lifts(SAT)]), sessions: [], now: sunday })?.id).toBe('day-5');
    }
  });
});

describe('days before the plan began', () => {
  const started = (when: Date, days?: PlanDay[]) => plan(days, { weekStart: WEEK, startedOn: when.toISOString() });

  it('are never missed, so a new person sees nothing on their first day', () => {
    // Signed up on Thursday: Monday and Wednesday never existed.
    expect(missed(on(THU), [], started(on(THU, 8)))).toBeNull();
    expect(missed(on(FRI), [], started(on(THU, 8)))).toBeNull();
    expect(missed(on(SAT), [], started(on(THU, 8)))).toBe('day-4');
    // Signed up late on Monday, a training day: nothing that day, and Monday's is still on offer on Tuesday.
    expect(missed(on(MON, 23), [], started(on(MON, 21)))).toBeNull();
    expect(missed(on(TUE), [], started(on(MON, 21)))).toBe('day-0');
  });

  it('for an older plan with no start date, take a sign that they were already training', () => {
    const older = (weekStart: string) => plan(undefined, { weekStart, startedOn: undefined });
    expect(missed(on(TUE), [], older('2026-11-16'))).toBe('day-0');
    expect(missed(on(TUE), [], older(WEEK))).toBeNull();
    expect(missed(on(TUE), lastWeek, older(WEEK))).toBe('day-0');
    // Only trained after that day, or on it: no sign.
    expect(missed(on(THU), [did(on(TUE), null, { sets: false })], older(WEEK))).toBe('day-2');
    expect(missed(on(TUE), [did(on(MON), null, { sets: false })], older(WEEK))).toBeNull();
  });

  it('are not counted when the start date can’t be read either', () => {
    expect(missed(on(TUE), [], plan(undefined, { weekStart: WEEK, startedOn: 'soon' }))).toBeNull();
  });
});

describe('what never counts as missed', () => {
  it('runs, cardio days and blacked-out days', () => {
    expect(missed(on(TUE), lastWeek, plan([lifts(MON, { exercises: [], cardio: [aRun] })]))).toBeNull();
    expect(missed(on(TUE), lastWeek, plan([lifts(MON, { exercises: [], cardio: [{ machine: 'bike', name: 'Easy ride', minutes: 20, cue: '' }] })]))).toBeNull();
    expect(missed(on(TUE), lastWeek, plan(), { answers: { blackoutDays: [MON] } })).toBeNull();
    expect(missed(on(THU), lastWeek, plan(), { answers: { blackoutDays: [WED] } })).toBe('day-0');
  });

  it('a runner’s lifting day is about the lifts alone', () => {
    const p = plan([lifts(MON, { cardio: [aRun] })]);
    const run: CardioEntry[] = [{ machine: 'outdoor', durationSec: 1800, run: { kind: 'easy', source: 'timer', plannedMinutes: 30 } }];
    // The run was done and the lifts were not.
    expect(missed(on(TUE), [...lastWeek, did(on(MON), 'day-0', { sets: false, cardio: run })], p)).toBe('day-0');
    // The lifts were done and the run was not: that is the running plan's business.
    expect(missed(on(TUE), [...lastWeek, did(on(MON), 'day-0')], p)).toBeNull();
    // On a day with no run, logging just the cardio finisher ticks the day, as it always has on Today.
    expect(missed(on(TUE), [...lastWeek, did(on(MON), 'day-0', { sets: false, cardio: run })])).toBeNull();
  });

  it('a day they lifted with partners, which is not logged to a plan day', () => {
    expect(missed(on(TUE), [...lastWeek, did(on(MON), null)])).toBeNull();
    // Caught up with a partner a day later.
    expect(missed(on(WED), [...lastWeek, did(on(TUE), null)])).toBeNull();
    // One such workout covers one day, and the one on its own date first.
    expect(missed(on(THU), [...lastWeek, did(on(WED), null)])).toBe('day-0');
    expect(missed(on(SAT), [...lastWeek, did(on(MON), null)])).toBe('day-4');
    // Today's own workout done with a partner says nothing about Monday.
    expect(missed(on(WED, 20), [...lastWeek, did(on(WED), null)])).toBe('day-0');
    // A walk on its own covers nothing.
    expect(missed(on(TUE), [...lastWeek, did(on(MON), null, { sets: false })])).toBe('day-0');
  });

  it('a workout done before the training days were moved', () => {
    // Monday's was done, then on Wednesday the days moved to Tuesday, Thursday, Saturday.
    const moved = moveDays(plan(), [TUE, THU, SAT]);
    expect(missed(on(WED), [...lastWeek, did(on(MON), 'day-0')], moved)).toBeNull();
  });

  it('days they were away for, once they are back', () => {
    const away = [did(new Date(2026, 9, 20, 9, 0), 'day-1')];
    expect(missed(on(THU), [...away, did(on(WED), 'day-2')])).toBeNull();
    // Missing Friday after coming back is an ordinary missed day.
    expect(missed(on(SAT), [...away, did(on(WED), 'day-2')])).toBe('day-4');
  });
});

describe('skipping', () => {
  it('is remembered for that day and week only', () => {
    const skipped = skipDay('u', 'day-0', on(TUE), null);
    expect(loadSkipped('u')).toEqual({ week: WEEK, days: ['day-0'] });
    expect(loadSkipped('someone-else')).toBeNull();
    expect(missed(on(WED), lastWeek, plan(), { skipped })).toBeNull();
    // Wednesday's own is not skipped with it.
    expect(missed(on(THU), lastWeek, plan(), { skipped })).toBe('day-2');
    // The same day next week starts fresh.
    expect(missed(on(TUE + 7), lastWeek, plan(), { skipped })).toBe('day-0');
    expect(skipDay('u', 'day-2', on(WED + 7), skipped)).toEqual({ week: '2026-11-30', days: ['day-2'] });
  });

  it('the latest one does not bring an older one back', () => {
    const skipped = skipDay('u', 'day-2', on(THU), null);
    expect(missed(on(THU), lastWeek, plan(), { skipped })).toBeNull();
    expect(skipDay('u', 'day-2', on(THU), skipped).days).toEqual(['day-2']);
  });

  it('holds until the app closes when the device can’t save it, and ignores a damaged record', () => {
    broken = true;
    expect(skipDay('u', 'day-0', on(TUE), null)).toEqual({ week: WEEK, days: ['day-0'] });
    expect(loadSkipped('u')).toBeNull();
    broken = false;
    for (const bad of ['{', '7', '{"week":1}', '{"week":"2026-11-23","days":"day-0"}']) {
      kept.set(skippedKey('u'), bad);
      expect(loadSkipped('u')).toBeNull();
    }
  });
});

describe('when a plan’s workouts began', () => {
  const answers: OnboardingAnswers = { goals: ['health'], experience: 'new', daysPerWeek: 3, trainingDays: [0, 2, 4], minutes: 45, equipment: 'gym', limitations: [] };
  const began = on(MON - 14, 7);
  const built = withRuleCardio(buildRulePlan(answers, began), answers);
  const runner: RunnerProfile = { goal: '5k', ability: 'run_15min', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-11-09', step: 0, stepWeek: '2026-11-09' };
  const running: OnboardingAnswers = { ...answers, runner };

  it('is set when the plan is built, and kept through swaps, moved days and adding or stopping runs', () => {
    const start = began.toISOString();
    expect(built.startedOn).toBe(start);
    expect(replaceExercise(built, 'day-0', 0, built.days[0].exercises[1]).startedOn).toBe(start);
    expect(withLiftDays(built, answers, [1, 3, 5], on(TUE), []).plan?.startedOn).toBe(start);
    const withRunsOn = runnerPlan(built, running, on(TUE), []);
    expect(withRunsOn.startedOn).toBe(start);
    expect(stopRunnerPlan(running, withRunsOn).plan.startedOn).toBe(start);
  });

  it('is kept when a runner’s plan rolls on to a new week, so Monday’s lifts can still be missed', async () => {
    let saved: WeeklyPlan = runnerPlan(built, running, began, []);
    const store = {
      userId: 'roller',
      getProfile: async () => ({ id: 'roller', displayName: '', answers: running }),
      saveProfile: async () => undefined,
      getPlan: async () => saved,
      savePlan: async (p: WeeklyPlan) => void (saved = p),
      listSessions: async () => [],
    };
    const { plan: rolled, changed } = await ensureRunWeek(store, on(TUE));
    expect(changed).toBe(true);
    expect(rolled).toMatchObject({ weekStart: WEEK, startedOn: began.toISOString() });
    expect(missedDay({ plan: rolled!, sessions: [], now: on(TUE) })?.dayOfWeek).toBe(MON);
  });

  it('comes through a backup, and a damaged one is left out', () => {
    expect(cleanBackupPlan(JSON.parse(JSON.stringify(built)))?.startedOn).toBe(began.toISOString());
    for (const bad of ['x', 5, null, 'x'.repeat(500)]) {
      const restored = cleanBackupPlan({ ...built, startedOn: bad });
      expect(restored).not.toBeNull();
      expect('startedOn' in restored!).toBe(false);
    }
  });
});
