// The exercise names Val is asked to use, and where they go in the prompts.
// No emulator and no network: build first, then run with Node's own runner.
//   npm run build && node --test test/guide-names.test.mjs
// That the names match the app's guides is checked from the app's side, by
// src/lib/__tests__/guide-names-sync.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GUIDE_NAMES } from '../lib/guide-names.js';
import { buildPrompt, exerciseNameRules, parseRunWeek, planSystemPrompt, SCAN_SYSTEM_PROMPT, SYSTEM_PROMPT, systemPrompt } from '../lib/prompt.js';

const lifter = { goals: ['health'], experience: 'new', daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
const all = [...GUIDE_NAMES.bodyweight, ...GUIDE_NAMES.dumbbells, ...GUIDE_NAMES.gym];
const runWeek = {
  runs: [{ index: 0, kind: 'easy', minutes: 30, label: 'Easy run 20 min', hard: false }],
  blackoutDays: [],
  longRunDay: null,
  raceDay: null,
  runDays: [],
  prevHardDay: null,
  latestLongRunDay: null,
  keepFreeDays: [],
};
/** The names in one line of the rules, with or without its "In a gym: " label. */
const namesIn = (rules) =>
  rules
    .split('\n')
    .slice(1)
    .flatMap((line) => line.replace(/^(No equipment|With dumbbells|In a gym): /, '').split(', '));

test('every name is listed once, in a form that is safe in a comma list', () => {
  assert.ok(all.length >= 77);
  assert.equal(new Set(all.map((n) => n.toLowerCase())).size, all.length);
  for (const name of all) assert.match(name, /^[A-Za-z][A-Za-z -]{1,39}$/);
});

test('the names follow the person’s equipment', () => {
  assert.deepEqual(namesIn(exerciseNameRules({ ...lifter, equipment: 'bodyweight' })), GUIDE_NAMES.bodyweight);
  assert.deepEqual(namesIn(exerciseNameRules({ ...lifter, equipment: 'dumbbells' })), [...GUIDE_NAMES.bodyweight, ...GUIDE_NAMES.dumbbells]);
  assert.deepEqual(namesIn(exerciseNameRules(lifter)), all);
  // No machine or barbell names for someone without them.
  for (const equipment of ['bodyweight', 'dumbbells']) {
    const rules = exerciseNameRules({ ...lifter, equipment });
    for (const name of GUIDE_NAMES.gym) assert.equal(namesIn(rules).includes(name), false, `${name} offered for ${equipment}`);
    assert.doesNotMatch(rules, /In a gym/);
  }
  assert.doesNotMatch(exerciseNameRules({ ...lifter, equipment: 'bodyweight' }), /No equipment: /);
});

test('scanned machines, or an equipment answer the app does not send, get every name', () => {
  const scanned = { ...lifter, equipment: 'bodyweight', scannedEquipment: [{ name: 'Leg press', kind: 'machine', exercises: [] }] };
  assert.deepEqual(namesIn(exerciseNameRules(scanned)), all);
  assert.deepEqual(namesIn(exerciseNameRules({ ...lifter, equipment: 'bodyweight', scannedEquipment: [] })), GUIDE_NAMES.bodyweight);
  for (const answers of [{}, { equipment: 'garage' }, { equipment: null }, null, undefined, 'text', 7, []]) {
    assert.deepEqual(namesIn(exerciseNameRules(answers)), all);
  }
});

test('the names come after the rules a build already got, which are unchanged', () => {
  for (const week of [undefined, null, parseRunWeek(runWeek)]) {
    for (const answers of [lifter, { ...lifter, equipment: 'dumbbells' }, {}]) {
      assert.equal(planSystemPrompt(answers, week), `${systemPrompt(week)}\n\n${exerciseNameRules(answers)}`);
    }
  }
  assert.ok(planSystemPrompt(lifter).startsWith(`${SYSTEM_PROMPT}\n\nExercise names. `));
  // The names never leak into the message, so the message a build sends is read as it always was.
  assert.doesNotMatch(buildPrompt(lifter), /Exercise names/);
});

test('the names stay a small part of the prompt', () => {
  assert.ok(exerciseNameRules(lifter).length < 2600, `${exerciseNameRules(lifter).length} characters`);
  assert.ok(exerciseNameRules({ ...lifter, equipment: 'bodyweight' }).length < 1500);
});

test('a scan is asked for the same names, and may still name a machine’s own move', () => {
  assert.ok(SCAN_SYSTEM_PROMPT.includes(`Exercises with a guide: ${all.join(', ')}\n`));
  assert.match(SCAN_SYSTEM_PROMPT, /When none of them fits what the machine does, name the exercise plainly/);
  assert.match(SCAN_SYSTEM_PROMPT, /You are not giving medical advice\.$/);
});
