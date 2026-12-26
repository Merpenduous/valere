import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  applySuggestion,
  askForReview,
  loadLookBack,
  lookBack,
  type LookBackState,
  lookBackKey,
  lookBackWeek,
  putAway,
  readReview,
  saveLookBack,
  type Suggestion,
  suggestionWords,
  type WeekFacts,
} from '../look-back';
import { mondayOf } from '../plan';
import { roomForLookBack } from '../today';
import type { CardioEntry, Effort, LoggedSet, OnboardingAnswers, PlanDay, WeeklyPlan, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
let broken = false;
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => {
      if (broken) throw new Error('no storage');
      return kept.get(k) ?? null;
    },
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

const [MON, TUE, WED, THU, FRI, SAT, SUN] = [0, 1, 2, 3, 4, 5, 6];
/** A time in a week: 0 is the week looked back on (Monday 7 December 2026), -1 the one before it, 1 the one after. */
const on = (week: number, dow: number, hour = 9) => new Date(2026, 11, 7 + 7 * week + dow, hour);
const NEXT_MONDAY = on(1, MON);

const MOVES = ['Goblet squat', 'Dumbbell bench press', 'Seated cable row', 'Split squat', 'Plank'];
const day = (dow: number, names = MOVES): PlanDay => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title: 'Full body',
  exercises: names.map((name) => ({ name, sets: 3, reps: name === 'Plank' ? 30 : 10, startWeightLb: name === 'Plank' ? null : 20, timed: name === 'Plank' || undefined, cue: '' })),
});
const plan = (days: number[] = [MON, WED, FRI], extra: Partial<WeeklyPlan> = {}): WeeklyPlan => ({
  weekStart: '2026-09-07',
  startedOn: new Date(2026, 8, 7, 12).toISOString(),
  rationale: '',
  source: 'rules',
  days: days.map((d) => day(d)),
  ...extra,
});
const answers: OnboardingAnswers = { goals: ['health'], experience: 'new', daysPerWeek: 3, trainingDays: [MON, WED, FRI], minutes: 45, equipment: 'gym', limitations: [] };
const fresh: LookBackState = { dismissed: null, declined: [], said: null };

type Opts = { names?: string[]; weight?: number; effort?: Effort | null; efforts?: Record<string, Effort>; short?: boolean; planDay?: number | null; cardio?: CardioEntry[]; feel?: 'bad' };
let n = 0;
function did(when: Date, o: Opts = {}): WorkoutSession {
  const names = o.names ?? MOVES;
  const sets: LoggedSet[] = names.flatMap((exercise) =>
    [0, 1].map((setIndex) => ({ exercise, setIndex, weightLb: exercise === 'Plank' ? null : (o.weight ?? 20), reps: exercise === 'Plank' ? 30 : 10, effort: o.efforts?.[exercise] ?? o.effort ?? null })),
  );
  const dow = o.planDay === undefined ? (when.getDay() + 6) % 7 : o.planDay;
  return {
    id: `s${n++}`,
    userId: 'u',
    loggedBy: 'u',
    planDayId: dow === null ? null : `day-${dow}`,
    title: 'Full body',
    startedAt: when.toISOString(),
    finishedAt: new Date(when.getTime() + 40 * 60000).toISOString(),
    sets,
    ...(o.cardio ? { cardio: o.cardio } : {}),
    ...(o.short ? { short: true } : {}),
    ...(o.feel ? { feel: o.feel } : {}),
  };
}
/** Workouts on these days of a week. */
const week = (w: number, days: number[], o: Opts = {}) => days.map((d) => did(on(w, d), o));
const all = (weeks: number[], days: number[], o?: Opts) => weeks.flatMap((w) => week(w, days, o));

const look = (sessions: WorkoutSession[], more: Partial<Parameters<typeof lookBack>[0]> = {}) => lookBack({ plan: plan(), sessions, answers, now: NEXT_MONDAY, state: fresh, ...more });
const kinds = (l: ReturnType<typeof look>) => l?.options.map((o) => o.kind);

describe('when it shows', () => {
  it('is this week from Sunday evening, last week through Wednesday, and nothing after that', () => {
    expect(lookBackWeek(on(0, SUN, 16))).toBeNull();
    expect(lookBackWeek(on(0, SUN, 17))?.when).toBe('this');
    expect(mondayOf(lookBackWeek(on(0, SUN, 20))!.monday)).toBe('2026-12-07');
    for (const d of [MON, TUE, WED]) {
      expect(lookBackWeek(on(1, d))?.when).toBe('last');
      expect(mondayOf(lookBackWeek(on(1, d))!.monday)).toBe('2026-12-07');
    }
    for (const d of [THU, FRI, SAT]) expect(lookBackWeek(on(1, d))).toBeNull();
  });

  it('stays away once it is put away, and is back the week after', () => {
    const sessions = all([-1, 0, 1], [MON, WED, FRI]);
    const state = putAway(fresh, '2026-12-07', NEXT_MONDAY);
    expect(look(sessions, { state })).toBeNull();
    expect(look(sessions, { state, now: on(2, MON) })?.week).toBe('2026-12-14');
  });

  it('is never for someone who has not finished a workout, or started in the last three days', () => {
    expect(look([])).toBeNull();
    expect(look([{ ...did(on(0, MON)), finishedAt: null }])).toBeNull();
    expect(look(week(0, [FRI]))).toBeNull();
    expect(look(week(0, [WED]))).not.toBeNull();
  });

  it('is never in a week they are being welcomed back', () => {
    // Last trained on a Friday, ten days before Monday.
    expect(look(all([-3, -1], [FRI]))).toBeNull();
    // Back on Monday morning: the card was there that day, so Tuesday stays quiet about last week.
    const back = [...week(-2, [MON]), did(on(1, MON))];
    expect(look(back, { now: on(1, TUE) })).toBeNull();
  });

  it('waits on Sunday evening while the day still has a workout to do', () => {
    const p = plan([MON, SUN]);
    const sessions = [...all([-1], [MON, SUN]), ...week(0, [MON])];
    expect(look(sessions, { plan: p, now: on(0, SUN, 19) })).toBeNull();
    expect(look([...sessions, did(on(0, SUN, 12))], { plan: p, now: on(0, SUN, 19) })?.when).toBe('this');
    expect(look(sessions, { plan: p })?.facts.done).toBe(1);
  });

  it('needs a plan with lifts on it', () => {
    expect(look(all([-1, 0], [MON]), { plan: { ...plan(), days: [] } })).toBeNull();
  });
});

describe('the three lines', () => {
  it('says what was done, one gain, and one kind thing', () => {
    const l = look([...week(-1, [MON, WED, FRI]), ...week(0, [MON, WED]), did(on(0, FRI), { weight: 25 })]);
    expect(l?.lines).toEqual(['You trained on 3 days last week: 5 different moves.', 'Goblet squat went from 20 lb to 25 lb.', 'You got to every workout on your plan.']);
    expect(l?.facts).toMatchObject({ daysTrained: 3, planned: 3, done: 3, moves: 5, gain: { move: 'Goblet squat', unit: 'lb', from: 20, to: 25 } });
  });

  it('counts runs and cardio, and claims nothing about them', () => {
    const run: CardioEntry = { machine: 'outdoor', durationSec: 1800, run: { kind: 'easy', source: 'manual' } };
    const bike: CardioEntry = { machine: 'bike', durationSec: 600 };
    const p = plan([MON, WED]);
    p.days.push({ id: 'day-5', dayOfWeek: SAT, title: 'Easy run', exercises: [], cardio: [{ machine: 'outdoor', name: 'Easy run', minutes: 30, cue: '', run: { kind: 'easy', blocks: [], week: 1, of: 8 } }] });
    const l = look([...week(-1, [MON, WED]), ...week(0, [MON, WED]), did(on(0, SAT), { names: [], cardio: [run, bike] })], { plan: p });
    expect(l?.lines[0]).toBe('You trained on 3 days last week: 5 different moves, 1 run and 1 other cardio session.');
    expect(l?.lines[2]).toBe('You got to every lifting day on your plan.');
  });

  it('does not call more help on an assisted machine a gain', () => {
    const l = look([...week(-1, [MON], { names: ['Assisted pull-up'], weight: 40 }), ...week(0, [MON], { names: ['Assisted pull-up'], weight: 60 })]);
    expect(l?.facts.gain).toBeNull();
    expect(l?.lines[1]).toBe('You finished 2 sets, and every one is practice.');
  });

  it('is kind about a quiet week', () => {
    const l = look(week(-1, [MON, WED, SAT]), { now: on(1, MON) });
    expect(l?.lines).toEqual(['No workouts last week, and that’s fine.', 'You have 3 workouts behind you, and they still count.', 'Quiet weeks happen. Your plan is right where you left it.']);
    expect(l?.working).toBe(false);
  });

  it('knows a first week, a new move, a short one and a moved one', () => {
    expect(look(week(0, [MON, WED]))?.lines[1]).toBe('That was your first week. You got started, and that’s the big step.');
    expect(look([...week(-1, [MON]), did(on(0, MON), { names: ['Leg press'] })])?.lines[1]).toBe('You logged 1 move for the first time.');
    expect(look([...week(-1, [MON]), did(on(0, MON), { short: true })])?.lines[2]).toBe('One of your workouts was a short one. Short ones count.');
    expect(look([...week(-1, [MON, WED, FRI]), did(on(0, TUE), { planDay: MON }), ...week(0, [WED, FRI])])?.lines[2]).toBe('You did a planned workout on a different day. That counts just the same.');
  });

  it('names the day that keeps getting missed', () => {
    const l = look(all([-2, -1, 0], [MON, WED]));
    expect(l?.lines[2]).toBe('Friday looks like a hard day to fit a workout in.');
    expect(l?.facts.trickyDay).toBe(FRI);
  });

  it('never scolds, never cuts to jargon, and has no em dashes', () => {
    const cases = [all([-2, -1, 0], [MON, WED]), week(-1, [SAT]), all([-3, -2, -1, 0], [MON, WED, FRI]), all([-1, 0], [MON], { short: true })];
    for (const s of cases) {
      const l = look(s)!;
      const words = [...l.lines, ...l.options.flatMap((o) => Object.values(suggestionWords(o, plan(), l.working)))].join(' ');
      expect(words).not.toMatch(/—|fail|behind on|should have|only |streak|volume|deload|RPE|!/i);
    }
  });
});

describe('the one suggestion', () => {
  it('is usually to keep it the same', () => {
    const l = look(all([-1, 0], [MON, WED, FRI]));
    expect(kinds(l)).toEqual(['keep']);
    expect(suggestionWords({ kind: 'keep' }, plan(), l!.working).title).toBe('Keep it the same');
    // One missed day in one week is not a pattern.
    expect(kinds(look([...week(-1, [MON, WED, FRI]), ...week(0, [MON, WED])]))).toEqual(['keep']);
  });

  it('does not say it is working when the last two workouts felt bad', () => {
    expect(look(all([-1, 0], [MON, WED, FRI], { feel: 'bad' }))?.working).toBe(false);
  });

  it('moves a day they keep missing to one they do train on', () => {
    // Friday's workout keeps getting done on Saturday.
    const sessions = [...all([-2, -1, 0], [MON, WED]), ...[-2, -1, 0].map((w) => did(on(w, SAT), { planDay: FRI }))];
    const l = look(sessions);
    expect(l?.options[0]).toEqual({ kind: 'move_day', from: FRI, to: SAT });
    const edit = applySuggestion(l!.options[0], { plan: plan(), answers, sessions, now: NEXT_MONDAY });
    expect(edit.answers).toMatchObject({ trainingDays: [MON, WED, SAT], daysPerWeek: 3 });
    expect(edit.plan?.days.map((d) => d.dayOfWeek)).toEqual([MON, WED, SAT]);
    expect(edit.plan?.days[2].exercises).toEqual(plan().days[2].exercises);
    // The new day is not held to the weeks before the move.
    const after = look(sessions, { plan: edit.plan!, answers: edit.answers });
    expect(kinds(after)).toEqual(['keep']);
    expect(after?.facts.trickyDay).toBeNull();
  });

  it('never moves onto a blacked-out day, or makes three days in a row', () => {
    const sat = [...all([-2, -1, 0], [MON, WED]), ...[-2, -1, 0].map((w) => did(on(w, SAT), { planDay: FRI }))];
    expect(kinds(look(sat, { answers: { ...answers, blackoutDays: [SAT] } }))).not.toContain('move_day');
    const tue = [...all([-2, -1, 0], [MON, WED]), ...[-2, -1, 0].map((w) => did(on(w, TUE), { planDay: FRI }))];
    expect(kinds(look(tue))).not.toContain('move_day');
  });

  it('goes down one day after two weeks with a miss, and drops the day missed most', () => {
    const l = look(all([-1, 0], [MON, WED]));
    expect(l?.options[0]).toEqual({ kind: 'fewer_days', drop: FRI, days: 2 });
    const edit = applySuggestion(l!.options[0], { plan: plan(), answers, sessions: [], now: NEXT_MONDAY });
    // A new number of days needs new workouts.
    expect(edit).toEqual({ answers: { ...answers, daysPerWeek: 2, trainingDays: [MON, WED] }, plan: null });
    // Two days a week is the fewest there is.
    expect(kinds(look(all([-1, 0], [MON]), { plan: plan([MON, THU]) }))).toEqual(['keep']);
    // Not for days that were before the plan began.
    expect(kinds(look(all([-1, 0], [MON, WED]), { plan: plan(undefined, { startedOn: on(-1, SAT).toISOString() }) }))).toEqual(['keep']);
  });

  it('switches to shorter workouts when most were short ones', () => {
    const sessions = [...week(-1, [MON, WED, FRI], { short: true }), ...week(0, [MON, WED, FRI], { short: true })];
    expect(look(sessions)?.options[0]).toEqual({ kind: 'shorter', minutes: 30 });
    expect(look(sessions, { answers: { ...answers, minutes: 60 } })?.options[0]).toEqual({ kind: 'shorter', minutes: 45 });
    expect(kinds(look(sessions, { answers: { ...answers, minutes: 30 } }))).toEqual(['keep']);
    expect(applySuggestion({ kind: 'shorter', minutes: 30 }, { plan: plan(), answers, sessions, now: NEXT_MONDAY })).toEqual({ answers: { ...answers, minutes: 30 }, plan: null });
    expect(kinds(look([...week(-1, [MON, WED, FRI]), did(on(0, MON), { short: true }), ...week(0, [WED, FRI])]))).toEqual(['keep']);
  });

  it('swaps a move that felt hard twice, on every day that has it', () => {
    const sessions = [...week(-1, [MON, WED, FRI]), did(on(0, MON)), did(on(0, WED), { efforts: { 'Split squat': 'hard' } }), did(on(0, FRI), { efforts: { 'Split squat': 'hard' } })];
    const pick = look(sessions)?.options[0] as Extract<Suggestion, { kind: 'swap' }>;
    expect(pick).toMatchObject({ kind: 'swap', move: 'Split squat', why: 'hard' });
    const edit = applySuggestion(pick, { plan: plan(), answers, sessions, now: NEXT_MONDAY });
    expect(edit.answers).toBeNull();
    for (const d of edit.plan!.days) {
      expect(d.exercises.map((e) => e.name)).toEqual(['Goblet squat', 'Dumbbell bench press', 'Seated cable row', pick.next.name, 'Plank']);
      expect(d.exercises[3].sets).toBe(3);
    }
    // Only once in a row is just a hard day.
    expect(kinds(look([...week(-1, [MON, WED, FRI]), ...week(0, [MON, WED]), did(on(0, FRI), { efforts: { 'Split squat': 'hard' } })]))).toEqual(['keep']);
  });

  it('goes by the last two times there really were, also when one came after the week', () => {
    const hard = { efforts: { 'Split squat': 'hard' } } as const;
    const sessions = [...week(-1, [MON, WED, FRI]), did(on(0, MON)), ...week(0, [WED, FRI], hard)];
    expect(kinds(look(sessions, { now: on(1, WED) }))).toEqual(['swap', 'keep']);
    // Monday it felt right, so "hard the last two times" would not be true on Wednesday.
    expect(kinds(look([...sessions, did(on(1, MON), { effort: 'right' })], { now: on(1, WED) }))).toEqual(['keep']);
  });

  it('names no days while a blacked-out one is still on the plan', () => {
    // Friday is blacked out and Monday keeps getting missed: two days "on Wednesday and Friday" would not be what they get.
    const sessions = [did(on(-2, MON)), did(on(-1, WED)), did(on(0, WED))];
    expect(kinds(look(sessions))).toContain('fewer_days');
    expect(kinds(look(sessions, { answers: { ...answers, blackoutDays: [FRI] } }))).toEqual(['keep']);
  });

  it('says lifting days to someone who also runs', () => {
    const p = plan();
    p.days.push({ id: 'day-5', dayOfWeek: SAT, title: 'Easy run', exercises: [], cardio: [{ machine: 'outdoor', name: 'Easy run', minutes: 30, cue: '', run: { kind: 'easy', blocks: [], week: 1, of: 8 } }] });
    expect(suggestionWords({ kind: 'fewer_days', drop: FRI, days: 2 }, p, false).title).toBe('Try two lifting days a week?');
    expect(suggestionWords({ kind: 'move_day', from: FRI, to: SUN }, p, false).done).toBe('Done. You lift on Monday, Wednesday and Sunday now.');
  });

  it('offers one swap at a time, and the next one after a no', () => {
    const hard = { 'Split squat': 'hard', 'Goblet squat': 'hard' } as const;
    const sessions = [...week(-1, [MON, WED, FRI]), did(on(0, MON)), ...week(0, [WED, FRI], { efforts: hard })];
    const first = look(sessions)!;
    expect(first.options.map((o) => o.kind)).toEqual(['swap', 'keep']);
    expect(first.options[0]).toMatchObject({ move: 'Goblet squat' });
    const state = { ...putAway(fresh, 'x', NEXT_MONDAY, first.options[0]), dismissed: null };
    expect(look(sessions, { state })?.options[0]).toMatchObject({ move: 'Split squat' });
  });

  it('swaps a move left out twice, for what they do instead when that fits', () => {
    const without = MOVES.filter((m) => m !== 'Split squat');
    const sessions = [...week(-1, [MON, WED, FRI]), did(on(0, MON)), did(on(0, WED), { names: [...without, 'Hip thrust'] }), did(on(0, FRI), { names: [...without, 'Hip thrust'] })];
    expect(look(sessions)?.options[0]).toMatchObject({ kind: 'swap', move: 'Split squat', why: 'skipped', next: { name: 'Hip thrust' } });
    // A move that has never been done may only just have joined the plan.
    expect(kinds(look([...all([-1, 0], [MON, WED, FRI], { names: without })]))).toEqual(['keep']);
    // The short version leaves moves out on purpose.
    expect(kinds(look([...week(-1, [MON, WED, FRI]), did(on(0, MON)), ...week(0, [WED, FRI], { names: without, short: true })]))).not.toContain('swap');
  });

  it('adds a day only after four steady weeks', () => {
    const four = all([-3, -2, -1, 0], [MON, WED, FRI]);
    const l = look(four);
    expect(l?.options.map((o) => o.kind)).toEqual(['add_day', 'keep']);
    const pick = l!.options[0] as Extract<Suggestion, { kind: 'add_day' }>;
    // Not Tuesday or Thursday, which would make three in a row.
    expect(pick.day).toBe(SAT);
    expect(applySuggestion(pick, { plan: plan(), answers, sessions: four, now: NEXT_MONDAY })).toMatchObject({ answers: { daysPerWeek: 4 }, plan: null });
    expect(kinds(look(four.slice(1)))).toEqual(['keep']);
    expect(kinds(look(all([-3, -2, -1, 0], [MON, TUE, THU, FRI]), { plan: plan([MON, TUE, THU, FRI]) }))).toEqual(['keep']);
    const runner = { ...answers, runner: { goal: '5k' } } as unknown as OnboardingAnswers;
    expect(kinds(look(four, { answers: runner }))).toEqual(['keep']);
  });

  it('is not repeated for four weeks after a no, and never without answers to change', () => {
    const missing = (w: number) => all([w - 2, w - 1, w], [MON, WED]);
    const no: Suggestion = { kind: 'fewer_days', drop: FRI, days: 2 };
    const state = putAway(fresh, '2026-12-07', NEXT_MONDAY, no);
    expect(kinds(look(missing(3), { state, now: on(4, MON, 8) }))).toEqual(['keep']);
    expect(kinds(look(missing(4), { state, now: on(5, MON) }))).toEqual(['fewer_days', 'keep']);
    expect(kinds(look(missing(0), { answers: null }))).toEqual(['keep']);
    // Taking "keep" is not a no to anything.
    expect(putAway(fresh, 'w', NEXT_MONDAY, { kind: 'keep' }).declined).toEqual([]);
  });

  it('does not change what it was given', () => {
    const p = plan();
    const sessions = all([-2, -1, 0], [MON, WED]);
    const was = JSON.stringify([p, sessions, answers]);
    for (const s of look(sessions, { plan: p })!.options) applySuggestion(s, { plan: p, answers, sessions, now: NEXT_MONDAY });
    expect(JSON.stringify([p, sessions, answers])).toBe(was);
  });
});

describe('what is sent, and what is taken back', () => {
  const facts: WeekFacts = {
    week: 'last',
    daysTrained: 3,
    planned: 3,
    done: 2,
    moves: 9,
    runs: 0,
    shortWorkouts: 0,
    gain: { move: 'Goblet squat', unit: 'lb', from: 20, to: 27.5 },
    trickyDay: FRI,
    movedWorkout: false,
    options: [{ kind: 'move_day', from: FRI, to: SAT }, { kind: 'fewer_days', days: 2 }, { kind: 'keep' }],
  };

  it('sends only counts, names and the options: no dates, ids or notes', () => {
    const l = look(all([-2, -1, 0], [MON, WED]))!;
    expect(Object.keys(l.facts).sort()).toEqual(['daysTrained', 'done', 'gain', 'movedWorkout', 'moves', 'options', 'planned', 'runs', 'shortWorkouts', 'trickyDay', 'week']);
    expect(JSON.stringify(l.facts)).not.toMatch(/2026|day-|"s\d|cue|drop|userId/);
    expect(l.facts.options).toEqual([{ kind: 'fewer_days', days: 2 }, { kind: 'keep' }]);
  });

  it('takes a reply that sticks to the facts', () => {
    const message = 'You trained 3 days and your Goblet squat went up 7.5 lb. Friday looks tricky, so Saturday might suit you better.';
    expect(readReview({ choice: 'move_day', message }, facts)).toEqual({ choice: 'move_day', message });
    expect(readReview({ choice: 'keep', message: 'Three days and one more good week.' }, facts)).not.toBeNull();
    expect(readReview({ choice: 'keep', message: 'A good week — really.' }, facts)?.message).toBe('A good week, really.');
  });

  it('turns down everything else, so the written words are used', () => {
    for (const raw of [
      null,
      undefined,
      'hello',
      {},
      { choice: 'keep' },
      { choice: 'keep', message: '' },
      { choice: 'keep', message: 'x'.repeat(601) },
      { choice: 'add_day', message: 'Add a day.' },
      { choice: 'nonsense', message: 'Hi.' },
      // A number and a day that are not in the facts.
      { choice: 'keep', message: 'You trained 5 days.' },
      { choice: 'keep', message: 'You trained five days.' },
      { choice: 'keep', message: 'Tuesday went well.' },
      // Saturday belongs to a change that was not picked.
      { choice: 'keep', message: 'Try Saturday.' },
    ]) {
      expect(readReview(raw, facts)).toBeNull();
    }
  });
});

describe('asking Val', () => {
  const facts = look(all([-1, 0], [MON, WED, FRI]))!.facts;
  it('gives her words when they hold up, and null for everything else, without ever throwing', async () => {
    expect(await askForReview(async () => ({ choice: 'keep', message: 'You trained 3 days.' }), facts)).toEqual({ choice: 'keep', message: 'You trained 3 days.' });
    expect(await askForReview(async () => ({ choice: 'add_day', message: 'More.' }), facts)).toBeNull();
    // A server that does not have the function yet, or is down.
    for (const code of ['functions/not-found', 'functions/internal', 'functions/deadline-exceeded']) {
      expect(await askForReview(async () => Promise.reject(Object.assign(new Error(code), { code })), facts)).toBeNull();
    }
  });
});

describe('on the device', () => {
  it('remembers, one person at a time, under a key that is wiped with the rest', () => {
    const state = { ...putAway(fresh, '2026-12-07', NEXT_MONDAY, { kind: 'add_day', day: 5, days: 4 }), said: { key: 'k', reply: { message: 'Hi', choice: 'keep' as const } } };
    saveLookBack('u', state);
    expect(lookBackKey('u')).toMatch(/^valere\./);
    expect(loadLookBack('u')).toEqual(state);
    expect(loadLookBack('v')).toEqual(fresh);
  });
  it('reads anything broken as nothing, and lives without storage', () => {
    for (const bad of ['{', '7', '[]', JSON.stringify({ dismissed: 4, declined: 'x', said: { key: 'k', reply: { message: 'm', choice: 'explode' } } }), JSON.stringify({ declined: [null, { key: 1 }] })]) {
      kept.set(lookBackKey('u'), bad);
      expect(loadLookBack('u')).toEqual(fresh);
    }
    broken = true;
    expect(loadLookBack('u')).toEqual(fresh);
    expect(saveLookBack('u', fresh)).toEqual(fresh);
  });
});

describe('the line on Today', () => {
  it('only shows when nothing more important does', () => {
    const d = day(MON);
    const card = { kind: 'day' as const, day: d, early: false, nextWeek: false, startAbove: false };
    expect(roomForLookBack({ cards: [card], logCardio: false })).toBe(true);
    expect(roomForLookBack({ cards: [{ kind: 'rest', did: null, next: d }, card], logCardio: true })).toBe(true);
    expect(roomForLookBack({ cards: [card, { kind: 'missed', day: d, compact: true }], logCardio: false })).toBe(false);
    expect(roomForLookBack({ cards: [{ kind: 'firstDay' }, card], logCardio: false })).toBe(false);
  });
});
