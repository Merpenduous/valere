import { expect, it, jest } from '@jest/globals';

import { LIMITS, REPORT_REASONS } from '../family';
import { lockedSize } from '../family-cipher';

jest.mock('expo-crypto', () => jest.requireActual('../test-support/phone-crypto'));

// The app, the database rules, the file rules and the server each hold these
// limits and formats. A change to one that misses another would fail on
// people's phones.
type Fs = { readFileSync(path: string, encoding: 'utf8'): string };
declare const __dirname: string;
const read = (p: string) => jest.requireActual<Fs>('node:fs').readFileSync(`${__dirname}/../../../${p}`, 'utf8');
const firestore = read('firestore.rules');
const storage = read('storage.rules');
const server = read('functions/src/family.ts');
const opener = read('functions/src/family-open.ts');
const crypto = read('src/lib/family-crypto.ts');
const cipher = read('src/lib/family-cipher.ts');
const MB = 1024 * 1024;

it('the same reasons for a report', () => {
  expect(server).toContain(`const REASONS = [${REPORT_REASONS.map((r) => `'${r.id}'`).join(', ')}]`);
});

it('the same stand-in for the spare key’s owner', () => {
  for (const f of [server, read('src/lib/family-keys.ts')]) expect(f).toContain("const SPARE = 'spare';");
});

it('the same limits', () => {
  expect(firestore).toContain(`name.size() <= ${LIMITS.familyName}`);
  expect(storage).toContain(`< ${LIMITS.familyBytes / MB / 1024} * 1024 * 1024 * 1024`);
  expect(server).toContain(`shortText(value, ${LIMITS.nickname})`);
  expect(server).toContain(`shortText(req.data?.name, ${LIMITS.familyName})`);
});

it('the largest video and picture still fit once encrypted', () => {
  const [video, photo] = [...storage.matchAll(/size <= (\d+) \* 1024 \* 1024\)/g)].map((m) => Number(m[1]) * MB);
  expect(lockedSize(LIMITS.videoBytes)).toBeLessThanOrEqual(video);
  expect(lockedSize(LIMITS.photoBytes)).toBeLessThanOrEqual(photo);
});

it('a report is opened the way a phone locks things', () => {
  // The words that tie a post to its place, and a piece of a file to its number.
  expect(crypto).toContain("`${p.commentId ? 'comment' : 'post'}|${where(p)}|${p.authorId}|${p.epoch}`");
  expect(opener).toContain("`${at.commentId ? 'comment' : 'post'}|${where}|${at.authorId}|${at.epoch}`");
  expect(cipher).toContain("`file|${at}|${n}|${last ? 'last' : 'more'}`");
  expect(opener).toContain("`file|${context}|${n++}|${last ? 'last' : 'more'}`");
  for (const f of [cipher, opener]) expect(f).toContain('PIECE = 1024 * 1024;');
});
