import { describe, expect, jest, test } from '@jest/globals';

import { askVal, SUGGESTED } from '../ask-val';
import type { WeeklyPlan, WorkoutSession } from '../types';

// today.ts keeps "let it go" on the phone; the test runner has no phone storage.
jest.mock('../local-storage', () => ({}));

const plan: WeeklyPlan = {
  weekStart: '2026-10-05',
  source: 'rules',
  rationale: '',
  days: [0, 2, 4].map((dayOfWeek) => ({
    id: `day-${dayOfWeek}`,
    dayOfWeek,
    title: dayOfWeek === 2 ? 'Full body B' : 'Full body A',
    exercises: [
      { name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' },
      { name: 'Seated cable row', sets: 3, reps: 12, startWeightLb: 40, cue: '' },
    ],
  })),
} as WeeklyPlan;

const done = (dayId: string, at: Date): WorkoutSession => ({
  id: `s-${at.getTime()}`,
  userId: 'u',
  loggedBy: 'u',
  planDayId: dayId,
  title: 'Full body A',
  startedAt: at.toISOString(),
  finishedAt: new Date(at.getTime() + 40 * 60000).toISOString(),
  sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10, effort: 'right' }],
});

const monday = new Date(2026, 9, 5, 9);
const ctx = (sessions: WorkoutSession[] = [], now = monday) => ({ plan, sessions, now });

describe('Ask Val', () => {
  test('every suggested question has an answer', () => {
    expect(SUGGESTED.length).toBeGreaterThanOrEqual(6);
    for (const q of SUGGESTED) {
      const a = askVal(q, ctx());
      expect(a?.question).toBe(q);
      expect(a!.body.length).toBeGreaterThan(0);
    }
  });

  test('a typed question lands on the right answer', () => {
    expect(askVal('my shoulder hurts on the press', ctx())?.question).toBe('Something hurts when I do an exercise');
    expect(askVal('Im really sore from Monday', ctx())?.question).toBe('I’m sore. Should I still work out?');
    expect(askVal('how heavy should the dumbbells be?', ctx())?.question).toBe('How much weight should I use?');
    expect(askVal('I skipped last week', ctx())?.question).toBe('I missed a workout. What now?');
    expect(askVal('how much protein do I need', ctx())?.question).toBe('What should I eat?');
    expect(askVal('the squat rack is taken', ctx())?.question).toBe('The machine I need is taken');
  });

  test('words inside other words do not match', () => {
    // "information" contains "form", "restaurant" contains "rest".
    expect(askVal('information about a restaurant', ctx())).toBeNull();
  });

  test('nothing written for it gives no answer rather than a wrong one', () => {
    expect(askVal('who won the game last night', ctx())).toBeNull();
    expect(askVal('   ', ctx())).toBeNull();
  });

  test('"what should I do today" is about this person’s own day', () => {
    expect(askVal('What should I do today?', ctx())!.body[0]).toMatch(/^Your first workout: Full body A/);
    const tuesday = new Date(2026, 9, 6, 9);
    const rest = askVal('What should I do today?', ctx([done('day-0', new Date(2026, 9, 5, 18))], tuesday))!;
    expect(rest.body[0]).toMatch(/Today is a rest day/);
    expect(rest.body[0]).toMatch(/Full body B on Wednesday/);
  });

  test('"how am I doing" counts the person’s own workouts', () => {
    expect(askVal('How am I doing?', ctx())!.body[0]).toMatch(/not logged a workout yet/);
    const two = [done('day-0', new Date(2026, 8, 28, 18)), done('day-2', new Date(2026, 8, 30, 18))];
    expect(askVal('How am I doing?', ctx(two))!.body[0]).toBe('You have logged 2 workouts so far.');
  });

  test('"how often" reads the plan', () => {
    expect(askVal('how many days should I train', ctx())!.body[0]).toBe('Your plan has 3 lifting days a week, which is enough to get stronger.');
  });

  test('pain answers point to a professional', () => {
    expect(askVal('my knee hurts', ctx())!.body.join(' ')).toMatch(/doctor or physiotherapist/);
  });
});
