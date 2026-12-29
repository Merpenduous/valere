import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { buildRulePlan, moveDays, replaceExercise } from '../plan';
import { earlierPlans, keepCopy, MAX_SAVED_PLANS, nameProblem, newLimitations, newSavedPlan, parseSavedPlans, savedAs, savedPlansFor, suggestName } from '../saved-plans';
import type { OnboardingAnswers, WeeklyPlan } from '../types';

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

const NOW = new Date(2026, 10, 18, 9);
const answers: OnboardingAnswers = { goals: ['strength'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: ['knees'] };
const three = buildRulePlan(answers, NOW);
const four = buildRulePlan({ ...answers, daysPerWeek: 4 }, new Date(2026, 10, 20, 9));
const hack = { name: 'Hack squat', sets: 5, reps: 5, startWeightLb: 90, cue: '' };

beforeEach(() => kept.clear());

describe('saved plans on the phone', () => {
  const plans = savedPlansFor({ social: false, userId: 'local' });

  it('keeps a plan with its swaps, and renames and deletes it', async () => {
    const swapped = replaceExercise(three, 'day-0', 0, hack);
    const a = newSavedPlan(swapped, '  Winter  ', ['knees'], NOW);
    const b = newSavedPlan(four, 'Summer', undefined, new Date(2026, 10, 19));
    await plans.add(a);
    await plans.add(b);
    const list = await plans.list();
    expect(list.map((s) => s.name)).toEqual(['Summer', 'Winter']);
    expect(list[1].plan.days[0].exercises[0]).toEqual(hack);
    expect(list[1].limitations).toEqual(['knees']);
    expect(savedAs(swapped, list)?.id).toBe(a.id);
    expect(savedAs(three, list)).toBeNull();
    await plans.rename(a.id, 'Cold months');
    await plans.remove(b.id);
    expect((await plans.list()).map((s) => s.name)).toEqual(['Cold months']);
    expect([...kept.keys()]).toEqual(['valere.savedPlans.local']);
  });

  it('stops at the most it keeps, and says so', async () => {
    for (let i = 0; i < MAX_SAVED_PLANS; i++) await plans.add(newSavedPlan(three, `Plan ${i}`, undefined, NOW));
    await expect(plans.add(newSavedPlan(four, 'One more', undefined, NOW))).rejects.toThrow('Delete one');
    expect(await plans.list()).toHaveLength(MAX_SAVED_PLANS);
  });

  it('copies the plan in use once, however often it is asked', async () => {
    await keepCopy(plans, three, ['knees'], NOW);
    await keepCopy(plans, three, ['knees'], NOW);
    await keepCopy(plans, four, ['knees'], NOW);
    expect((await plans.list()).map((s) => s.plan.days.length).sort()).toEqual([3, 4]);
  });

  it('leaves out what is not a plan without losing the rest', async () => {
    const good = newSavedPlan(three, 'Good', undefined, NOW);
    kept.set('valere.savedPlans.local', JSON.stringify({ a: null, b: { name: 'No plan' }, c: { name: '', plan: three }, d: 7, [good.id]: good }));
    expect((await plans.list()).map((s) => s.name)).toEqual(['Good']);
    kept.set('valere.savedPlans.local', 'not json');
    expect(await plans.list()).toEqual([]);
    expect(parseSavedPlans([good])).toEqual([]);
  });
});

describe('names', () => {
  const saved = [newSavedPlan(three, 'Winter', undefined, NOW)];
  it('must be there and be the only one', () => {
    expect(nameProblem('  ', saved)).toBe('Give it a name.');
    expect(nameProblem('winter ', saved)).toBe('You already have a plan with that name.');
    expect(nameProblem('Winter', saved, saved[0].id)).toBeNull();
    expect(nameProblem('Summer', saved)).toBeNull();
  });
  it('are suggested without clashing', () => {
    const first = suggestName(three, [], NOW);
    expect(first).toMatch(/^3-day plan, /);
    expect(suggestName(three, [newSavedPlan(four, first, undefined, NOW)], NOW)).toBe(`${first} (2)`);
  });
});

describe('newLimitations', () => {
  it('names only the sore spots added since, and nothing when it is not known', () => {
    expect(newLimitations({ limitations: ['knees'] }, ['knees', 'back'])).toEqual(['back']);
    expect(newLimitations({}, ['back'])).toEqual([]);
  });
});

describe('earlierPlans', () => {
  const at = (d: number) => new Date(2026, 10, d).toISOString();
  const v = (id: string, d: number, plan: unknown) => ({ id, at: at(d), plan });
  const old = buildRulePlan({ ...answers, limitations: [] }, new Date(2026, 9, 1));
  const oldSwapped: WeeklyPlan = replaceExercise(old, 'day-0', 0, hack);
  const versions = [v('5', 24, moveDays(four, [0, 1, 2, 4])), v('4', 20, four), v('3', 12, oldSwapped), v('2', 6, old), v('1', 2, { broken: true })];

  it('lists each replaced plan once, as it last was, with the day it was replaced', () => {
    expect(earlierPlans(versions, moveDays(four, [0, 1, 2, 4]), [])).toEqual([{ id: '3', until: at(20), plan: expect.objectContaining({ startedOn: old.startedOn }) }]);
    expect(earlierPlans(versions, null, [])[0].plan.days[0].exercises[0].name).toBe('Hack squat');
  });
  it('leaves out plans that are saved already or in use', () => {
    expect(earlierPlans(versions, four, [newSavedPlan(oldSwapped, 'Mine', undefined, NOW)])).toEqual([]);
    expect(earlierPlans(versions, oldSwapped, [])).toEqual([]);
    expect(earlierPlans([], null, [])).toEqual([]);
  });
  it('lists a deleted plan as ending the day it was deleted, with and without a new one since', () => {
    const deleted = [v('6', 25, null), v('5', 20, four), v('4', 12, oldSwapped)];
    expect(earlierPlans(deleted, null, []).map((e) => [e.id, e.until])).toEqual([['5', at(25)], ['4', at(20)]]);
    const since = moveDays(four, [0, 1, 2, 4]);
    expect(earlierPlans([v('7', 27, { ...since, startedOn: at(27) }), ...deleted], since, []).map((e) => e.id)).toEqual(['5', '4']);
  });
  it('keeps one that was taken off the list off it, and the same workouts from longer ago', () => {
    const again = { ...four, startedOn: at(1) };
    const list = [v('6', 25, null), v('5', 20, four), v('4', 12, oldSwapped), v('3', 1, again)];
    expect(earlierPlans(list, null, [], ['5']).map((e) => e.id)).toEqual(['4']);
    expect(earlierPlans(list, null, [], ['5', '4'])).toEqual([]);
  });
});
