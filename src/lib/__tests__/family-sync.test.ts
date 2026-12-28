import { expect, it, jest } from '@jest/globals';

import { LIMITS, QUESTIONS, REACTIONS, REPORT_REASONS } from '../family';

// The app, the database rules, the file rules and the server each hold these
// limits. A change to one that misses another would fail on people's phones.
type Fs = { readFileSync(path: string, encoding: 'utf8'): string };
declare const __dirname: string;
const read = (p: string) => jest.requireActual<Fs>('node:fs').readFileSync(`${__dirname}/../../../${p}`, 'utf8');
const firestore = read('firestore.rules');
const storage = read('storage.rules');
const server = read('functions/src/family.ts');
const list = (ids: { id: string }[]) => ids.map((r) => `'${r.id}'`).join(', ');
const MB = 1024 * 1024;

it('the same reactions everywhere', () => {
  expect(firestore).toContain(`in [${list(REACTIONS)}]`);
  expect(server).toContain(`const REACTIONS = [${list(REACTIONS)}]`);
});

it('the same reasons for a report', () => {
  expect(server).toContain(`const REASONS = [${list(REPORT_REASONS)}]`);
});

it('the same limits', () => {
  expect(firestore).toContain(`text.size() <= ${LIMITS.text}`);
  expect(firestore).toContain(`text.size() <= ${LIMITS.comment}`);
  expect(firestore).toContain(`list.size() <= ${LIMITS.photos}`);
  expect(firestore).toContain(`m.seconds <= ${LIMITS.videoSeconds}`);
  expect(firestore).toContain(`name.size() <= ${LIMITS.familyName}`);
  expect(storage).toContain(`size <= ${LIMITS.photoBytes / MB} * 1024 * 1024`);
  expect(storage).toContain(`size <= ${LIMITS.videoBytes / MB} * 1024 * 1024`);
  expect(storage).toContain(`< ${LIMITS.familyBytes / MB / 1024} * 1024 * 1024 * 1024`);
  expect(server).toContain(`shortText(value, ${LIMITS.nickname})`);
  expect(server).toContain(`shortText(req.data?.name, ${LIMITS.familyName})`);
  const longest = Math.max(...QUESTIONS.map((q) => q.length));
  expect(Number(/question\.size\(\) <= (\d+)/.exec(firestore)?.[1])).toBeGreaterThanOrEqual(longest);
});
