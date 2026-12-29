import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { cleanBackupPlan } from '../data-transfer';
import { workoutsOf } from '../keep-plan';
import type { OwnExercise, OwnExerciseStore } from '../own-exercises';
import { buildRulePlan, withRuleCardio } from '../plan';
import { checkKey, checkPlan, checkRequest, noteFor, planToUse, putInUse, readAnswer, readChecked } from '../plan-check';
import { blankDay, blankItem, buildDays, type DraftItem, draftFromPlan, draftFromText, planOf, problemsIn, titleFor } from '../plan-draft';
import { differences, factsOf, goalsFor, hardOn, needsMore, partOf, phoneCheck } from '../plan-facts';
import { readPlanText } from '../plan-text';
import { hasRun, runsOf } from '../run-plan';
import type { Store } from '../store';
import type { CardioMachine, Goal, Limitation, OnboardingAnswers, PlanDay, RunnerProfile, WeeklyPlan, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));
const mockCall = jest.fn<(request: unknown) => Promise<{ data: unknown }>>();
const mockCallable = jest.fn<(name: string) => void>();
jest.mock('firebase/functions', () => ({
  httpsCallable: (_: unknown, name: string) => {
    mockCallable(name);
    return (request: unknown) => mockCall(request);
  },
}));
jest.mock('../firebase', () => ({ firebase: { functions: {} }, backendConfigured: true }));

// Monday 16 November 2026.
const NOW = new Date(2026, 10, 16, 9, 0);
const me: OnboardingAnswers = { goals: ['strength'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [], trainingDays: [0, 2, 4] };
const racer: RunnerProfile = { goal: '10k', ability: 'run_30min', runsPerWeek: 3, surface: 'treadmill', startedOn: '2026-10-05', step: 5, stepWeek: '2026-11-16', raceDate: '2027-03-20', runDays: [1, 3, 5] };

const ex = (name: string, sets = 3, reps = 10, startWeightLb: number | null = 20) => ({ name, sets, reps, startWeightLb, cue: '', own: true });
const day = (dow: number, exercises: PlanDay['exercises'], cardio?: PlanDay['cardio']): PlanDay => ({ id: `day-${dow}`, dayOfWeek: dow, title: `Day ${dow}`, exercises, ...(cardio ? { cardio } : {}) });
const walk = (minutes: number, machine: CardioMachine = 'treadmill') => ({ machine, name: 'Treadmill', minutes, cue: '' });
const full = (dow: number) => day(dow, [ex('Leg press'), ex('Chest press machine'), ex('Seated cable row')]);
const check = (days: PlanDay[], a: OnboardingAnswers = me, runDays: number[] = []) => phoneCheck(days, a, runDays, NOW);

const session = (names: string[]): WorkoutSession =>
  ({ id: 's', startedAt: '2026-11-10T10:00:00.000Z', finishedAt: '2026-11-10T11:00:00.000Z', sets: names.map((exercise) => ({ exercise, reps: 10, weightLb: 50 })) }) as unknown as WorkoutSession;

beforeEach(() => {
  mockCall.mockReset();
  mockCallable.mockReset();
});

describe('the plan as it is put in', () => {
  const fill = (name: string, more: Partial<DraftItem> = {}) => ({ ...blankItem('weights', name), sets: '3', reps: '8', ...more });

  it('goes from text to a plan with the numbers as they were written', () => {
    const { days, left } = draftFromText(readPlanText('Monday: Push\nBench press 3x8 @ 95 lb\nPlank 3 x 30 sec\nThursday\nSquat 5x5 135\n20 min bike'), me);
    expect(left).toEqual([]);
    expect(problemsIn(days, me).size).toBe(0);
    const built = buildDays(days, [], [], NOW).days;
    expect(built.map((d) => d.dayOfWeek)).toEqual([0, 3]);
    expect(built[0].exercises.map((e) => [e.sets, e.reps, e.startWeightLb ?? 0, e.timed === true])).toEqual([[3, 8, 95, false], [3, 30, 0, true]]);
    expect(built[1].exercises[0]).toMatchObject({ sets: 5, reps: 5, startWeightLb: 135, own: true });
    expect(built[1].cardio).toEqual([expect.objectContaining({ machine: 'bike', minutes: 20 })]);
  });

  it('asks for what is missing rather than filling it in', () => {
    const { days, left } = draftFromText(readPlanText('Monday\nSquat\nBench press 3x8\nTreadmill'), me);
    const problems = [...problemsIn(days, me).values()];
    expect(problems).toEqual(['How many sets and reps?']);
    expect(left).toEqual(['Treadmill']);
  });

  it('puts workouts with no day on the days they train now', () => {
    const { days } = draftFromText(readPlanText('Day 1\nSquat 3x8\nDay 2\nBench press 3x8\nDay 3\nRow 3x8'), { ...me, trainingDays: [1, 3, 5] });
    expect(days.map((d) => d.day)).toEqual([1, 3, 5]);
  });

  it('says so when a day is blacked out, empty, or has the same exercise twice', () => {
    const days = [{ ...blankDay(6), items: [fill('Squat')] }, blankDay(1), { ...blankDay(2), items: [fill('Row'), fill('row')] }];
    const p = problemsIn(days, { blackoutDays: [6] });
    expect(p.get(days[0].id)).toMatch(/blacked out Sunday/);
    expect(p.get(days[1].id)).toMatch(/Nothing in this one/);
    expect(p.get(days[2].items[1].id)).toMatch(/twice/);
  });

  it('refuses numbers that can’t be right', () => {
    const bad = [fill('A lift', { sets: '0' }), fill('B lift', { sets: '40' }), fill('C lift', { reps: '9999' }), fill('D lift', { weight: 'heavy' }), fill('')];
    expect(problemsIn([{ ...blankDay(0), items: bad }], me).size).toBe(5);
  });

  it('uses the name an exercise already has, and lists only new ones as their own', () => {
    const mine: OwnExercise[] = [{ id: 'e1', name: 'Landmine Twist', kind: 'weights', addedAt: '2026-11-01T00:00:00.000Z' }];
    const draft = [{ ...blankDay(0), items: [fill('landmine twist'), fill('Grandpa’s farm lift'), fill('bench press')] }];
    const { days, own } = buildDays(draft, mine, [session(['Bench Press'])], NOW);
    expect(days[0].exercises[0].name).toBe('Landmine Twist');
    expect(days[0].exercises[2].name.toLowerCase()).toBe('bench press');
    expect(own.map((e) => e.name)).toEqual(['Grandpa’s farm lift']);
  });

  it('gives a workout with no name one from what is in it', () => {
    expect(titleFor(day(0, [ex('Leg press')]), 0)).toBe('Legs');
    expect(titleFor(day(0, [ex('Leg press'), ex('Bench press')]), 0)).toBe('Full body');
    expect(titleFor(day(0, [], [walk(20)]), 0)).toBe('Treadmill');
  });

  it('starts from a plan Valentior has, without its runs, and comes back the same', () => {
    const plan = withRuleCardio(buildRulePlan(me, NOW), me);
    const again = buildDays(draftFromPlan(plan), [], [], NOW).days;
    expect(differences(workoutsOf(plan), again)).toEqual([]);
  });
});

describe('what is counted', () => {
  it('knows what a move trains', () => {
    const parts = (names: string) => names.split(', ').map(partOf);
    expect(parts('Barbell squat, Romanian deadlift, Walking lunge, Hip thrust, Leg extension')).toEqual(['legs', 'legs', 'legs', 'legs', 'legs']);
    expect(parts('Bench press, OHP, Push-up, Dumbbell fly, Dip')).toEqual(['push', 'push', 'push', 'push', 'push']);
    expect(parts('Barbell row, Pull-up, Lat pulldown, Face pull')).toEqual(['pull', 'pull', 'pull', 'pull']);
    expect(parts('Plank, Hanging leg raise, Sit-ups')).toEqual(['core', 'core', 'core']);
    expect(parts('Biceps curl, Calf raise')).toEqual(['other', 'other']);
  });

  it('adds up sets, days and cardio, and counts a run day once', () => {
    const f = factsOf([full(0), { ...full(2), cardio: [walk(20)] }], [2, 5]);
    expect(f).toMatchObject({ liftingDays: 2, activeDays: 3, cardioMinutes: 20 });
    expect(f.sets).toMatchObject({ legs: 6, push: 6, pull: 6 });
  });

  it('knows moves that are hard on a sore spot, and gentler ones that aren’t', () => {
    expect(hardOn('Walking lunge', ['knees', 'back'])).toEqual(['knees']);
    expect(hardOn('Deadlift', ['back'])).toEqual(['back']);
    expect(hardOn('Box squat', ['knees'])).toEqual([]);
    expect(hardOn('Bench press', ['knees'])).toEqual([]);
  });

  it('only says gear is missing when it knows the move', () => {
    const home = { equipment: 'bodyweight' as const };
    expect(needsMore('Lat pulldown', home)).toBe(true);
    expect(needsMore('Grandpa’s farm lift', home)).toBe(false);
    expect(needsMore('Lat pulldown', me)).toBe(false);
  });

  it('lists each difference between two weeks', () => {
    const after = [{ ...full(0), exercises: [ex('Goblet squat', 3, 10), ex('Chest press machine', 4, 10), ex('Seated cable row')] }, full(3)];
    expect(differences([full(0), full(1)], after)).toEqual([
      'Monday: Goblet squat (3 × 10) in place of Leg press.',
      'Monday: Chest press machine, 4 × 10 instead of 3 × 10.',
      'Tuesday: Day 1 comes off.',
      'Thursday: new workout, Day 3.',
    ]);
  });
});

describe('the check on the phone', () => {
  it('agrees with every plan Valentior starts someone on', () => {
    const goals: Goal[][] = [['strength'], ['muscle'], ['fat_loss'], ['health'], ['strength', 'fat_loss']];
    const sore: Limitation[][] = [[], ['knees'], ['back'], ['shoulders'], ['knees', 'back', 'shoulders']];
    const wrong: string[] = [];
    for (const g of goals)
      for (const equipment of ['gym', 'dumbbells', 'bodyweight'] as const)
        for (const limitations of sore)
          for (const daysPerWeek of [2, 3, 4, 5] as const)
            for (const minutes of [30, 45, 60] as const)
              for (const birthYear of [1990, 1950]) {
                const a: OnboardingAnswers = { ...me, goals: g, equipment, limitations, daysPerWeek, minutes, birthYear, trainingDays: undefined };
                const r = check(workoutsOf(withRuleCardio(buildRulePlan(a, NOW), a)), a);
                if (r.verdict !== 'fits') wrong.push(`${g} ${equipment} ${limitations} ${daysPerWeek}d ${minutes}m ${birthYear}: ${r.verdict} ${[...r.care, ...r.gaps].join(' | ')}`);
              }
    expect(wrong.slice(0, 12)).toEqual([]);
  });

  it('says a plan with nothing but arms is not there yet for strength, and what to add', () => {
    const r = check([day(0, [ex('Biceps curl')]), day(2, [ex('Triceps pushdown')])]);
    expect(r.verdict).toBe('not_yet');
    expect(r.gaps.join(' ')).toMatch(/your legs, pushing .* and pulling/);
    expect(phoneCheck(r.days!, me, [], NOW).verdict).toBe('fits');
  });

  it('adds cardio for losing fat and says so', () => {
    const r = check([full(0), full(2), full(4)], { ...me, goals: ['fat_loss'] });
    expect(r.verdict).toBe('nearly');
    expect(r.changes[0].what).toMatch(/^End 3 workouts with/);
    expect(factsOf(r.days!).cardioMinutes).toBeGreaterThan(0);
  });

  it('puts a sore spot first and swaps the move out', () => {
    const r = check([day(0, [ex('Walking lunge'), ex('Chest press machine'), ex('Seated cable row')]), full(3)], { ...me, limitations: ['knees'] });
    expect(r.care[0]).toMatch(/Walking lunge can be hard on sore knees/);
    expect(r.days!.flatMap((d) => d.exercises).some((e) => hardOn(e.name, ['knees']).length)).toBe(false);
  });

  it('asks for the goal, or the event, instead of guessing', () => {
    for (const a of [{ ...me, goals: [] as Goal[], goalNote: 'Keep up with my kids' }, { ...me, goals: ['event'] as Goal[] }, { ...me, goals: ['event'] as Goal[], goalNote: 'A 10 mile hike' }]) {
      const r = check([full(0), full(2)], a);
      expect([r.verdict, r.missing.length, r.days]).toEqual(['cannot_say', 1, null]);
    }
  });

  it('never talks about losing fat to someone under 18, and keeps the weights light', () => {
    const teen: OnboardingAnswers = { ...me, goals: ['fat_loss'], birthYear: 2011 };
    expect(goalsFor(teen, NOW)).toEqual(['health']);
    const r = check([day(0, [ex('Barbell squat', 5, 1, 200), ex('Bench press', 5, 1, 150), ex('Barbell row')]), full(3)], teen);
    expect(JSON.stringify({ ...r, days: null })).not.toMatch(/fat|weight loss|lose/i);
    expect(r.care.join(' ')).toMatch(/very heavy/);
    expect(r.days![0].exercises.every((e) => e.reps >= 8)).toBe(true);
  });

  it('says when no day is left free, counting runs', () => {
    expect(check([0, 2, 4, 6].map(full), { ...me, runner: racer }, [1, 3, 5]).care.join(' ')).toMatch(/no day off/);
  });

  it('says six lifting days are a lot for someone new, and not for someone who has trained', () => {
    const six = [0, 1, 2, 3, 4, 5].map(full);
    expect(check(six).care.join(' ')).toMatch(/a lot to start with/);
    expect(check(six, { ...me, experience: 'returning' }).care).toEqual([]);
  });

  it('says when a workout is much longer than the time they have', () => {
    const long = day(0, ['Leg press', 'Chest press machine', 'Seated cable row', 'Hip thrust', 'Lat pulldown', 'Shoulder press', 'Leg curl', 'Plank row'].map((n) => ex(n, 5, 10)));
    expect(check([long, full(3)], { ...me, minutes: 30 }).gaps.join(' ')).toMatch(/you said 30/);
  });
});

const val = (more: object = {}) => ({ verdict: 'fits', headline: 'Good for strength.', care: [], good: ['It has legs.'], gaps: [], changes: [], missing: [], days: null, ...more });
const sent = (d: PlanDay) => ({ dayOfWeek: d.dayOfWeek, title: d.title, exercises: d.exercises.map((e) => ({ name: e.name, sets: e.sets, reps: e.reps, timed: e.timed === true, startWeightLb: e.startWeightLb, cue: e.cue })), cardio: [] as unknown[] });
const read = (raw: unknown, before = [full(0), full(2)], a = me) => readAnswer(raw, before, a, [], NOW);

describe('what Val is sent', () => {
  it('has the plan, the goal and the date, and nothing from the running profile or their history', () => {
    const r = checkRequest([full(0), full(3)], { ...me, runner: racer }, '2027-03-20', NOW, [session(['Secret lift'])]);
    expect(r.check.target).toEqual({ by: '2027-03-20', weeksAway: 18 });
    expect(r.check.runs.length).toBeGreaterThan(0);
    expect(r.check.runs.every((x) => Object.keys(x).sort().join() === 'hard,kind,label,minutes')).toBe(true);
    const text = JSON.stringify(r);
    expect(text).not.toMatch(/runner|raceDate|run_30min|Secret lift|stepWeek/);
    expect(JSON.stringify(checkRequest([full(0)], { ...me, runner: racer }, null, NOW, []))).not.toMatch(/2027-03-20/);
  });

  it('has a key that follows the plan, the goal and the date', () => {
    const k = (days: PlanDay[], a = me, by: string | null = null) => checkKey(days, a, by, NOW, []);
    expect(k([full(0)])).toBe(k([full(0)]));
    expect(new Set([k([full(0)]), k([full(1)]), k([full(0)], { ...me, goals: ['muscle'] }), k([full(0)], me, '2027-01-01')]).size).toBe(4);
  });
});

describe('what Val sends back', () => {
  it('is passed on when it is sound', () => {
    expect(read(val())).toMatchObject({ by: 'val', verdict: 'fits', headline: 'Good for strength.', days: null });
  });

  it('is nothing when it isn’t an answer', () => {
    for (const x of [null, 'fits', {}, val({ verdict: 'guaranteed' })]) expect(read(x)).toBeNull();
  });

  it('can’t say a plan fits when it is hard on a sore spot nobody mentioned', () => {
    const a = read(val(), [day(0, [ex('Walking lunge'), ex('Chest press machine'), ex('Seated cable row')]), full(3)], { ...me, limitations: ['knees'] })!;
    expect(a.verdict).toBe('nearly');
    expect(a.care[0]).toMatch(/Walking lunge/);
    expect(a.headline).not.toBe('Good for strength.');
  });

  it('keeps exercises that were there as theirs, and never makes one heavier', () => {
    const next = [sent(full(0)), sent(full(2))];
    next[0].exercises[0].startWeightLb = 200;
    next[0].exercises.push({ name: 'Plank', sets: 3, reps: 30, timed: true, startWeightLb: null, cue: 'Breathe.' });
    const a = read(val({ verdict: 'nearly', days: next }))!;
    expect(a.days![0].exercises[0]).toMatchObject({ name: 'Leg press', startWeightLb: 20, own: true });
    expect(a.days![0].exercises[3].name).toBe('Plank');
  });

  it('isn’t offered when it uses a blacked out day or takes the last day off', () => {
    const on = (dows: number[]) => val({ verdict: 'nearly', days: dows.map((d) => sent(full(d))) });
    expect(read(on([0, 2, 6]), undefined, { ...me, blackoutDays: [6] })!.days).toBeNull();
    expect(read(on([0, 1, 2, 3, 4, 5, 6]))!.days).toBeNull();
    expect(read(on([0, 2]))!.days).toBeNull(); // nothing changed
    expect(read(on([0, 2, 4]))!.days).toHaveLength(3);
  });

  it('never brings in a move that is hard on them, or a run for a runner', () => {
    const next = [sent(full(0)), sent(full(2))];
    next[0].exercises.push({ name: 'Walking lunge', sets: 3, reps: 10, timed: false, startWeightLb: null, cue: '' });
    next[1].cardio = [{ machine: 'treadmill', name: 'Tempo run', minutes: 20, distance: null, cue: '' }, { machine: 'bike', name: 'Easy ride', minutes: 10, distance: null, cue: '' }];
    const days = read(val({ verdict: 'nearly', days: next }), undefined, { ...me, limitations: ['knees'], runner: racer })!.days!;
    expect(days.flatMap((d) => d.exercises).some((e) => hardOn(e.name, ['knees']).length)).toBe(false);
    expect(days.flatMap((d) => d.cardio ?? []).map((c) => c.name)).toEqual(['Easy ride']);
  });
});

describe('asking', () => {
  const days = [full(0), full(2)];
  it('is one call when signed in, and none without an account', async () => {
    mockCall.mockResolvedValue({ data: { answer: val() } });
    expect(await checkPlan(days, me, null, true, [], NOW)).toMatchObject({ answer: { by: 'val' } });
    expect(mockCallable.mock.calls).toEqual([['checkPlan']]);
    expect(await checkPlan(days, me, null, false, [], NOW)).toMatchObject({ answer: { by: 'phone', verdict: 'fits' }, instead: 'no_account' });
    expect(mockCall).toHaveBeenCalledTimes(1);
  });

  it('answers on the phone, and says why, when Val can’t', async () => {
    for (const [code, instead] of [['functions/resource-exhausted', 'limit'], ['functions/not-found', 'unreachable'], ['functions/deadline-exceeded', 'unreachable']]) {
      mockCall.mockRejectedValueOnce(Object.assign(new Error('x'), { code }));
      expect(await checkPlan(days, me, null, true, [], NOW)).toMatchObject({ answer: { by: 'phone' }, instead });
    }
    mockCall.mockResolvedValueOnce({ data: { answer: 'hello' } });
    expect(await checkPlan(days, me, null, true, [], NOW)).toMatchObject({ instead: 'unreachable' });
  });

  it('reads a kept answer back, and nothing else', async () => {
    const kept = await checkPlan(days, me, null, false, [], NOW);
    expect(readChecked(JSON.parse(JSON.stringify(kept)))).toMatchObject({ key: kept.key });
    for (const x of [null, 'x', {}, { key: 'a' }, { key: 'a', answer: { verdict: 'fits' } }]) expect(readChecked(x)).toBeNull();
  });
});

describe('using it', () => {
  const checked = { answer: { ...phoneCheck([full(1), full(4)], me, [], NOW), by: 'val' as const }, key: 'k' };
  const mine = () => {
    const put = jest.fn(async () => undefined);
    return { put, store: { put } as unknown as OwnExerciseStore };
  };
  function fakeStore() {
    const plans: (WeeklyPlan | null)[] = [];
    const profiles: OnboardingAnswers[] = [];
    const store = { listSessions: async () => [], savePlan: async (p: WeeklyPlan | null) => void plans.push(p), saveProfile: async (_: string, a: OnboardingAnswers) => void profiles.push(a), getPlan: async () => null } as unknown as Store;
    return { store, plans, profiles };
  }

  it('moves the training days to the plan’s, and marks it as their own', async () => {
    const s = fakeStore();
    await putInUse(s.store, mine().store, { displayName: 'Sam', answers: me }, [full(1), full(4)], [], noteFor(checked, false, NOW), NOW);
    expect(s.plans).toHaveLength(1);
    expect(s.plans[0]).toMatchObject({ own: true, startedOn: NOW.toISOString() });
    expect(s.plans[0]!.days.map((d) => d.dayOfWeek)).toEqual([1, 4]);
    expect(s.profiles[0].trainingDays).toEqual([1, 4]);
  });

  it('puts a runner’s runs around it', () => {
    const { plan } = planToUse([full(0), full(4)], '', { ...me, runner: racer }, NOW, []);
    expect(runsOf(plan).length).toBe(3);
    expect(workoutsOf(plan).map((d) => d.dayOfWeek)).toEqual([0, 4]);
    expect(plan.days.some(hasRun)).toBe(true);
  });

  it('lists only the new exercises that ended up in it, and isn’t held up by the list', async () => {
    const own = [ex('Grandpa’s farm lift'), ex('Left out lift')].map((e, i) => ({ id: `e${i}`, name: e.name, kind: 'weights' as const, addedAt: NOW.toISOString() }));
    const m = mine();
    const s = fakeStore();
    await putInUse(s.store, m.store, { displayName: 'Sam', answers: me }, [day(0, [ex('Grandpa’s farm lift')])], own, '', NOW);
    expect(m.put.mock.calls).toEqual([[own[0]]]);
    m.put.mockRejectedValueOnce(new Error('offline') as never);
    await putInUse(s.store, m.store, { displayName: 'Sam', answers: me }, [day(0, [ex('Grandpa’s farm lift')])], own, '', NOW);
    expect(s.plans).toHaveLength(2);
  });

  it('has a note that names no weekday, so it stays true', () => {
    for (const verdict of ['fits', 'nearly', 'not_yet', 'cannot_say'] as const)
      for (const changed of [true, false]) expect(noteFor({ ...checked, answer: { ...checked.answer, verdict } }, changed, NOW)).toMatch(/^You put this plan in yourself\. Val checked it on Nov 16, [^\d]*$/);
  });

  it('stays their own through a backup', () => {
    const plan = planOf([full(0)], 'Mine.', NOW);
    expect(cleanBackupPlan(JSON.parse(JSON.stringify(plan)))).toMatchObject({ own: true, rationale: 'Mine.' });
    expect(cleanBackupPlan(JSON.parse(JSON.stringify({ ...plan, own: undefined })))).not.toHaveProperty('own');
  });
});
