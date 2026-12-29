import { describe, expect, it, jest } from '@jest/globals';

import { PIECE, lockedSize, lockFile, unlockFile } from '../family-cipher';
import {
  codeKeys,
  fromText,
  itemKey,
  lock,
  lockCard,
  lockInvite,
  lockItem,
  lockPrevious,
  lockReaction,
  newCode,
  newKey,
  newPhoneKeys,
  openInvite,
  openKey,
  type PhoneCard,
  type Place,
  readCard,
  sealKey,
  toText,
  unlock,
  unlockItem,
  unlockPrevious,
  unlockReaction,
} from '../family-crypto';

jest.mock('expo-crypto', () => jest.requireActual('../test-support/phone-crypto'));

const bytes = (n: number, f = (i: number) => i * 7) => Uint8Array.from({ length: n }, (_, i) => f(i) & 255);
const place: Place = { familyId: 'A', postId: 'p1', authorId: 'nana', epoch: 3 };

describe('locking', () => {
  it('turns bytes into text and back, whatever the length', () => {
    for (let n = 0; n < 70; n++) expect(fromText(toText(bytes(n)))).toEqual(bytes(n));
    expect(toText(bytes(3, () => 255))).toBe('____');
    expect(() => fromText('a+b/')).toThrow();
  });
  it('opens with the right key and place only, and never looks the same twice', () => {
    const k = newKey();
    const box = lock(k, bytes(10), 'here');
    expect(unlock(k, box, 'here')).toEqual(bytes(10));
    expect(lock(k, bytes(10), 'here')).not.toBe(box);
    expect(() => unlock(newKey(), box, 'here')).toThrow();
    expect(() => unlock(k, box, 'there')).toThrow();
    const b = fromText(box);
    for (const i of [0, 24, b.length - 1]) {
      const changed = b.slice();
      changed[i] ^= 1;
      expect(() => unlock(k, toText(changed), 'here')).toThrow();
    }
    expect(() => unlock(k, box.slice(0, 40), 'here')).toThrow();
  });
});

describe('posts', () => {
  const k = newKey();
  const box = lockItem(k, { text: 'First snow today! ❄️' }, place);
  it('a post opens where it was put, and can’t be passed off as another person’s, post’s or family’s', () => {
    expect(unlockItem(k, box, place)).toEqual({ text: 'First snow today! ❄️' });
    for (const other of [{ authorId: 'ray' }, { postId: 'p2' }, { familyId: 'B' }, { epoch: 4 }, { commentId: 'c' }]) expect(() => unlockItem(k, box, { ...place, ...other })).toThrow();
  });
  it('the key to one post, which a report hands over, opens no other and does not give the family’s away', () => {
    const one = itemKey(k, place);
    expect(one).not.toEqual(k);
    expect(() => unlockItem(one, box, place)).toThrow();
    expect(itemKey(k, { ...place, postId: 'p2' })).not.toEqual(one);
    expect(itemKey(k, { ...place, commentId: 'c' })).not.toEqual(one);
  });
  it('short words all take the same room', () => {
    const size = (text: string) => lockItem(k, { text }, place).length;
    expect(size('Yes')).toBe(size('No, not this week, sorry'));
  });
  it('the longest post fits what the rules let in', () => {
    const media = Array.from({ length: 4 }, () => ({ type: 'jpg', key: toText(newKey()), width: 2048, height: 2048 }));
    expect(lockItem(k, { text: '漢'.repeat(2000), question: 'x'.repeat(160), media }, place).length).toBeLessThan(16000);
    expect(lockItem(k, { text: '漢'.repeat(1000) }, { ...place, commentId: 'c' }).length).toBeLessThan(8000);
  });
  it('a reaction says nothing by its size, and belongs to one person on one post', () => {
    const r = lockReaction(k, 'love', 'A', 'p1', 'ray', 3);
    expect(r).toMatch(/^3\.[A-Za-z0-9_-]+$/);
    expect(lockReaction(k, 'laugh', 'A', 'p1', 'ray', 3)).toHaveLength(r.length);
    expect(r.length).toBeLessThan(160);
    expect(unlockReaction(k, r, 'A', 'p1', 'ray')).toBe('love');
    expect(() => unlockReaction(k, r, 'A', 'p1', 'mom')).toThrow();
    expect(() => unlockReaction(k, r, 'A', 'p2', 'ray')).toThrow();
  });
});

describe('keys', () => {
  it('the newest opens the one before, and not the other way round', () => {
    const [old, next] = [newKey(), newKey()];
    const box = lockPrevious(next, old, 'A', 2);
    expect(unlockPrevious(next, box, 'A', 2)).toEqual(old);
    expect(() => unlockPrevious(old, box, 'A', 2)).toThrow();
    expect(() => unlockPrevious(next, box, 'A', 3)).toThrow();
  });
  it('a key sealed for one phone opens on that phone only', async () => {
    const [mine, other] = [await newPhoneKeys(), await newPhoneKeys()];
    const k = newKey();
    const box = await sealKey(mine.pub, k, 'A', 'ph', 2);
    expect(await openKey(mine.secret, box, 'A', 'ph', 2)).toEqual(k);
    await expect(openKey(other.secret, box, 'A', 'ph', 2)).rejects.toThrow();
    await expect(openKey(mine.secret, box, 'A', 'ph', 3)).rejects.toThrow();
    await expect(openKey(mine.secret, box, 'B', 'ph', 2)).rejects.toThrow();
  });
  it('a phone’s card shows the family wrote it, about that phone', () => {
    const k = newKey();
    const card: PhoneCard = { userId: 'ray', kind: 'phone', pub: 'P', check: 'c', name: 'Pixel' };
    const box = lockCard(k, card, 'A', 'ph', 1);
    const says = { uid: 'ray', kind: 'phone', pub: 'P' };
    expect(readCard(k, box, 'A', 'ph', 1, says)).toEqual(card);
    for (const lie of [{ uid: 'zed' }, { pub: 'Z' }, { kind: 'spare' }]) expect(readCard(k, box, 'A', 'ph', 1, { ...says, ...lie })).toBeNull();
    expect(readCard(newKey(), box, 'A', 'ph', 1, says)).toBeNull();
    expect(readCard(k, 'made-up', 'A', 'ph', 1, says)).toBeNull();
  });
});

describe('codes', () => {
  it('are long, easy to read, and different', () => {
    const codes = Array.from({ length: 200 }, newCode);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{16}$/);
    expect(new Set(codes).size).toBe(200);
  });
  it('open an invite, and what the server keeps gives neither the code nor the key', async () => {
    const code = newCode();
    const [a, again, wrong] = await Promise.all([codeKeys(code), codeKeys(code), codeKeys(newCode())]);
    const k = newKey();
    const box = lockInvite(a, 'A', k, 1);
    expect(openInvite(again, box, 'A', 1)).toEqual(k);
    expect(again.id).toBe(a.id);
    expect(() => openInvite(wrong, box, 'A', 1)).toThrow();
    expect(() => openInvite(again, box, 'B', 1)).toThrow();
    for (const secret of [code, toText(k), toText(a.key)]) expect(`${a.id} ${box}`).not.toContain(secret);
    // The same code always makes the same paper phone.
    expect(await a.phone()).toEqual(await again.phone());
  });
});

describe('files', () => {
  const memory = (b: Uint8Array) => ({ size: b.length, read: (o: number, l: number) => b.subarray(o, o + l) });
  const run = async (what: typeof lockFile, b: Uint8Array, key: string, at: string) => {
    const out: Uint8Array[] = [];
    await what(memory(b), (x) => void out.push(x), key, at);
    return Uint8Array.from(out.flatMap((x) => [...x]));
  };
  const key = toText(newKey());
  // Comparing a megabyte item by item the usual way takes minutes.
  const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
  it('come back as they went, around the size of a piece too', async () => {
    for (const n of [0, 1, 1000, PIECE - 1, PIECE, PIECE + 1]) {
      const b = bytes(n);
      const box = await run(lockFile, b, key, 'A/p/0');
      expect(box).toHaveLength(lockedSize(n));
      expect(same(await run(unlockFile, box, key, 'A/p/0'), b)).toBe(true);
    }
  });
  it('don’t open when cut short, reordered, changed, moved, or with another key', async () => {
    const box = await run(lockFile, bytes(2 * PIECE + 5), key, 'A/p/0');
    const step = PIECE + 28;
    const swapped = Uint8Array.from([...box.subarray(step, 2 * step), ...box.subarray(0, step), ...box.subarray(2 * step)]);
    const changed = box.slice();
    changed[step + 50] ^= 1;
    for (const bad of [box.subarray(0, 2 * step), box.subarray(0, step), box.subarray(step), swapped, changed]) await expect(run(unlockFile, bad, key, 'A/p/0')).rejects.toThrow();
    await expect(run(unlockFile, box, key, 'A/p/1')).rejects.toThrow();
    await expect(run(unlockFile, box, toText(newKey()), 'A/p/0')).rejects.toThrow();
  });
});
