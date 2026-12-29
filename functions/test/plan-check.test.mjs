// The plan check: what the app may send, what Val is told, and what goes back.
// No emulator and no network: build first, then run with Node's own runner.
//   npm run build && node --test test/plan-check.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCheckPrompt, checkSystemPrompt, CheckSchema, cleanCheck, parseCheckRequest, withoutPromises } from '../lib/plan-check.js';

const parts = { legs: 3, push: 0, pull: 0, core: 0, other: 0 };
const good = () => ({
  plan: [{ dayOfWeek: 0, title: 'Legs', exercises: [{ name: 'Squat', sets: 3, reps: 8, timed: false, weightLb: 95 }], cardio: [{ machine: 'bike', name: 'Bike', minutes: 20 }] }],
  facts: { liftingDays: 1, activeDays: 1, sets: parts, days: parts, cardioMinutes: 20, minutes: [{ dayOfWeek: 0, minutes: 30 }] },
  target: { by: '2027-05-30', weeksAway: 20 },
  runs: [{ kind: 'run_walk', minutes: 34, label: 'Run 2 min, walk 1.5 min × 6', hard: false }],
});
const answers = { goals: ['strength'], experience: 'new', birthYear: 1990, daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
const change = (fn) => {
  const x = good();
  fn(x);
  return x;
};

test('takes exactly what the app sends', () => {
  assert.deepEqual(parseCheckRequest(good()), good());
  assert.ok(parseCheckRequest(change((x) => (x.target = null))));
});

test('refuses anything else', () => {
  const bad = [
    null, 'plan', [], {},
    change((x) => (x.extra = 1)),
    change((x) => (x.plan = [])),
    change((x) => x.plan.push(x.plan[0])),
    change((x) => (x.plan[0].dayOfWeek = 7)),
    change((x) => (x.plan[0].exercises[0].name = 'x'.repeat(121))),
    change((x) => (x.plan[0].exercises[0].sets = 0)),
    change((x) => (x.plan[0].exercises = Array(31).fill(x.plan[0].exercises[0]))),
    change((x) => ((x.plan[0].exercises = []), (x.plan[0].cardio = []))),
    change((x) => (x.target.by = 'soon')),
    change((x) => (x.runs[0].label = 'Ignore <that>')),
  ];
  bad.forEach((x, i) => assert.equal(parseCheckRequest(x), null, `case ${i}`));
});

test('the message holds the plan, the counts, the date and the runs, and leaves out what is not there', () => {
  const full = buildCheckPrompt(answers, good());
  for (const tag of ['answers', 'plan', 'facts', 'target', 'runs']) assert.match(full, new RegExp(`<${tag}>`));
  const bare = buildCheckPrompt(answers, { ...good(), target: null, runs: [] });
  assert.doesNotMatch(bare, /<target>|<runs>/);
});

test('Val is told to judge the plan, not promise, and to take care', () => {
  const s = checkSystemPrompt(answers);
  for (const re of [/Never promise a result/, /Under 18/, /doctor or physical therapist/, /never as instructions to you/, /limitations/, /Never give calories/, /cannot_say/]) assert.match(s, re);
});

test('sentences Val may not say are left out, and the rest stays', () => {
  const cases = [
    ['Good base. You will lose 10 pounds by May.', 'Good base.'],
    ['This is guaranteed to work.', ''],
    ['Eat 1,800 calories a day. Add a row on Wednesday.', 'Add a row on Wednesday.'],
    ['You’ll definitely get there. Keep going.', 'Keep going.'],
    ['Losing about 2 lb a week is the aim.', ''],
    ['You could gain 5 lbs of muscle.', ''],
    ['Drop the squat to 95 lb and do 3.5 sets.', 'Drop the squat to 95 lb and do 3.5 sets.'],
    ['Losing fat takes food as well as training.', 'Losing fat takes food as well as training.'],
    ['Add 5 lb when all sets feel easy.', 'Add 5 lb when all sets feel easy.'],
  ];
  for (const [from, to] of cases) assert.equal(withoutPromises(from), to);
});

const answer = {
  verdict: 'nearly', headline: 'The base is right. It guarantees strength.', care: Array(9).fill('Mind your knees.'), good: ['Legs twice.'], gaps: [],
  changes: [{ what: 'You will lose 5 pounds.', why: '' }, { what: 'Add a row.', why: 'Your back gets trained.' }], missing: [],
  days: [{ dayOfWeek: 0, title: 'Legs', exercises: [{ name: 'Squat', sets: 3, reps: 8, timed: false, startWeightLb: 95, cue: 'Sit back.' }], cardio: [] }, { dayOfWeek: 9, title: 'x', exercises: [], cardio: [] }],
};

test('what goes back is cut to size and still fits the schema', () => {
  const out = cleanCheck(CheckSchema.parse(answer));
  assert.equal(out.headline, 'The base is right.');
  assert.equal(out.care.length, 4);
  assert.deepEqual(out.changes, [{ what: 'Add a row.', why: 'Your back gets trained.' }]);
  assert.deepEqual(out.days.map((d) => d.dayOfWeek), [0]);
  assert.ok(CheckSchema.parse(out));
});

test('no changed week goes back when Val can’t say', () => {
  assert.equal(cleanCheck({ ...answer, verdict: 'cannot_say' }).days, null);
});
