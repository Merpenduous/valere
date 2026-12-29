import { describe, expect, it, jest } from '@jest/globals';

import type { BioData, BioEntry } from '../biometrics';
import { bmi, bodyNumbers, feetAndInches, heightFrom, type ScaleBody } from '../scale-body';
import { bodyOhms, introduce, looksLikeScale, readMessage, shortUuid } from '../scale-protocol';
import { loadScaleProfile, rememberScaleUsed, saveScaleProfile, scaleBody, skippedWeighIns, skipWeighIns } from '../scale-profile';
import { type ReaderState, ScaleReader } from '../scale-reader';
import { sinceLast, storedForYou, toWeighIn } from '../scale-result';
import { ScaleSession } from '../scale-session';
import { deleteAllHealthData } from '../sleep-store';
import type { Store } from '../store';
import { FakeClock, FakeLink, hello, LIMBS, message, result, shortResult, stored, weight } from '../testing/fake-scale';
import { weighInEntries } from '../weigh-in';

// Every person, weight and resistance here is made up.
const ADA: ScaleBody = { male: false, heightCm: 165, age: 40 };
const KID: ScaleBody = { male: true, heightCm: 140, age: 11 };
const KG = 70;

describe('reading messages', () => {
  it('reads a hello, a weight on the way and a steady one', () => {
    expect(readMessage(hello(0x20))).toEqual({ kind: 'hello', first: 7, unitFlag: 0x20 });
    expect(readMessage(hello(0))).toMatchObject({ unitFlag: 0 });
    expect(readMessage(weight(KG))).toEqual({ kind: 'weight', kg: 70, steady: false });
    expect(readMessage(weight(68.25, true))).toEqual({ kind: 'weight', kg: 68.25, steady: true });
  });
  it('reads a result in one message, and only a sensible resistance', () => {
    expect(readMessage(shortResult(KG, 512))).toEqual({ kind: 'result', kg: 70, ohms: 512 });
    expect(readMessage(shortResult(KG, 0))).toEqual({ kind: 'result', kg: 70 });
    // The long kind holds part of a list there, not a resistance.
    expect(readMessage(result(KG)[0])).toEqual({ kind: 'result', kg: 70 });
  });
  it('reads an older weigh-in with its time', () => {
    const at = Date.UTC(2026, 1, 1, 7, 30);
    expect(readMessage(stored(KG, at)[0])).toEqual({ kind: 'stored', kg: 70, at });
  });
  it('refuses anything damaged, short or unknown', () => {
    const bad = weight(KG);
    bad[8] ^= 1;
    expect(readMessage(bad)).toBeNull();
    expect(readMessage(weight(KG).slice(0, 19))).toBeNull();
    expect(readMessage([])).toBeNull();
    expect(readMessage(message(1, 0x10, 0, 0xc3, [1, 2, 3]))).toBeNull();
  });
});

describe('the body reading', () => {
  it('adds up the trunk and limbs over both halves', () => {
    const [a, b] = result(KG);
    expect(bodyOhms(a, b)).toBe(500);
    const [c, d] = stored(KG, Date.UTC(2026, 1, 1), [LIMBS[0], [24, 240, 240, 220, 220]]);
    expect(bodyOhms(c, d)).toBe(492);
  });
  it('is nothing when halves don’t match, are damaged, or feet or hands came off', () => {
    const [a, b] = result(KG);
    expect(bodyOhms(null, b)).toBeNull();
    expect(bodyOhms(b, a)).toBeNull();
    expect(bodyOhms(weight(KG), b)).toBeNull();
    expect(bodyOhms(a, [...b.slice(0, 19), b[19] ^ 1])).toBeNull();
    const [c, d] = result(KG, [LIMBS[0], [20, 0, 250, 230, 230]]);
    expect(bodyOhms(c, d)).toBeNull();
  });
});

describe('introducing the person', () => {
  it('sends two sound messages that say who is on, and leaves the screen’s units alone', () => {
    const [ack, who] = introduce({ first: 7, unitFlag: 0x20 }, { ...ADA, male: true }, Date.UTC(2026, 2, 2));
    for (const f of [ack, who]) {
      expect(f).toHaveLength(20);
      expect(f[19] & 0x20).toBe(0x20);
      expect(f.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)).toBe(true);
    }
    expect([ack[3], ack[4]]).toEqual([0xb0, 7]);
    expect(who[3]).toBe(0xba);
    expect(who[14]).toBe(165);
    expect(who[17]).toBe(0x80 | 40);
    expect(((who[4] << 24) | (who[5] << 16) | (who[6] << 8) | who[7]) >>> 0).toBe(Date.UTC(2026, 2, 2) / 1000);
  });
});

describe('finding the scale', () => {
  it('knows its service however the phone writes it', () => {
    expect(shortUuid('0000FFB0-0000-1000-8000-00805F9B34FB')).toBe('ffb0');
    expect(looksLikeScale(['180F', 'FFB0'])).toBe(true);
    expect(looksLikeScale(['0000ffb0-0000-1000-8000-00805f9b34fb'])).toBe(true);
    expect(looksLikeScale(['180f'])).toBe(false);
    expect(looksLikeScale(undefined)).toBe(false);
  });
});

describe('body numbers', () => {
  it('estimates an adult’s, and they fit together', () => {
    const n = bodyNumbers(ADA, KG, 500);
    expect(n.bodyFatPct).toBeGreaterThan(20);
    expect(n.bodyFatPct).toBeLessThan(45);
    const leanLb = n.muscleLb! + n.boneLb!;
    expect(leanLb / 2.2046226 / KG + n.bodyFatPct! / 100).toBeCloseTo(1, 5);
    expect(weighInEntries(toWeighIn(ADA, { kg: KG, ohms: 500 }, 0))).toHaveLength(5);
  });
  it('gives a child or teenager a weight only', () => {
    expect(bodyNumbers(KID, 35, 600)).toEqual({});
    expect(bodyNumbers({ ...ADA, age: 17 }, KG, 500)).toEqual({});
    expect(bodyNumbers({ ...ADA, age: 18 }, KG, 500)).not.toEqual({});
  });
  it('gives nothing without a reading, or when it doesn’t fit the person', () => {
    expect(bodyNumbers(ADA, KG, undefined)).toEqual({});
    expect(bodyNumbers({ ...ADA, heightCm: 220 }, 50, 300)).toEqual({});
  });
  it('reads heights and gives them back', () => {
    expect(heightFrom('5', '6')).toBe(167.6);
    expect(heightFrom('5', '')).toBe(152.4);
    expect(feetAndInches(167.6)).toEqual({ feet: '5', inches: '6' });
    expect(feetAndInches(182.8)).toEqual({ feet: '6', inches: '0' });
    for (const [f, i] of [['', '6'], ['5', '12'], ['9', '0'], ['5.5', ''], ['5', 'x']]) expect(heightFrom(f, i)).toBeNull();
    expect(bmi(165, 154.3)).toBe(25.7);
  });
});

describe('one connection', () => {
  const session = (who = ADA) => {
    const clock = new FakeClock();
    const sent: number[][] = [];
    const s = new ScaleSession(who, (f) => sent.push(...f), clock.now);
    return { s, clock, sent };
  };
  it('says who is on once, however often the scale says hello', () => {
    const { s, sent } = session();
    s.message(hello());
    s.message(hello());
    expect(sent).toHaveLength(2);
  });
  it('keeps the first finished result when someone steps back on', () => {
    const { s } = session();
    result(KG).forEach((d) => s.message(d));
    s.message(weight(30, true));
    expect(s.finish()).toEqual({ kg: 70, ohms: 500 });
  });
  it('doesn’t mix an older weigh-in into this one', () => {
    const { s } = session();
    const at = Date.UTC(2026, 1, 1);
    stored(55, at).forEach((d) => s.message(d));
    s.message(stored(56, at + 1000)[0]); // Its second half never comes.
    result(KG).forEach((d) => s.message(d));
    expect(s.stored).toEqual([
      { kg: 55, at, ohms: 500 },
      { kg: 56, at: at + 1000 },
    ]);
    expect(s.finish()).toEqual({ kg: 70, ohms: 500 });
  });
  it('has nothing when nobody stood still', () => {
    const { s } = session();
    s.message(weight(40));
    expect(s.finish()).toBeNull();
  });
});

describe('from stepping on to a weigh-in', () => {
  async function weigh(says: [number, number[]][], set: (l: FakeLink) => void = () => undefined, during?: (r: ScaleReader, s: ReaderState) => void) {
    const clock = new FakeClock();
    const link = new FakeLink(clock, says);
    set(link);
    const seen: ReaderState[] = [];
    let over = false;
    const reader: ScaleReader = new ScaleReader(
      link,
      ADA,
      (s) => {
        seen.push(s);
        during?.(reader, s);
      },
      clock.now,
      clock.sleep,
    );
    const start = clock.time;
    reader.run().then(() => {
      over = true;
    });
    await clock.run(() => over);
    return { last: seen[seen.length - 1], seen, link, over, took: clock.time - start };
  }
  const NORMAL: [number, number[]][] = [
    [100, hello()],
    [600, weight(35)],
    [1200, weight(69.8)],
    [3000, weight(KG, true)],
    [9000, result(KG)[0]],
    [9100, result(KG)[1]],
  ];

  it('goes the whole way, answers the scale, and lets go of it', async () => {
    const { last, seen, link, over } = await weigh(NORMAL);
    expect(over).toBe(true);
    expect([...new Set(seen.map((s) => s.step))]).toEqual(['starting', 'looking', 'connecting', 'weighing', 'done']);
    expect(last).toMatchObject({ step: 'done', reading: { kg: 70, ohms: 500 }, stored: [] });
    expect(link.sent.map((f) => f[3])).toEqual([0xb0, 0xba]);
    expect([link.scanning, link.open_]).toEqual([false, false]);
  });
  it('keeps the weight when there is no body reading, after a fair wait', async () => {
    const { last, took } = await weigh([...NORMAL.slice(0, 4), [5000, shortResult(KG)]]);
    expect(last).toMatchObject({ step: 'done', reading: { kg: 70 } });
    expect((last as { reading: object }).reading).not.toHaveProperty('ohms');
    expect(took).toBeGreaterThan(25_000);
    expect(took).toBeLessThan(40_000);
  });
  it('doesn’t wait when the person only wants the weight', async () => {
    const { last, took } = await weigh(NORMAL.slice(0, 4), undefined, (r, s) => s.step === 'weighing' && s.steady && r.finishNow());
    expect(last).toMatchObject({ step: 'done', reading: { kg: 70 } });
    expect(took).toBeLessThan(6000);
  });
  it('keeps the steady weight when the scale hangs up early', async () => {
    const { last } = await weigh(NORMAL.slice(0, 4), (l) => (l.hangsUp = 4000));
    expect(last).toMatchObject({ step: 'done', reading: { kg: 70 } });
  });
  it('says so when nothing usable came', async () => {
    expect((await weigh(NORMAL.slice(0, 2), (l) => (l.hangsUp = 2000))).last).toEqual({ step: 'failed', why: 'dropped' });
    expect((await weigh([[100, [1, 2, 3]]])).last).toEqual({ step: 'failed', why: 'not-understood' });
    expect((await weigh([], (l) => (l.isScale = false))).last).toEqual({ step: 'failed', why: 'not-understood' });
    expect((await weigh([], (l) => (l.opensWith = new Error('no answer')))).last).toEqual({ step: 'failed', why: 'dropped' });
  });
  it('stops looking after a while', async () => {
    const { last, link } = await weigh([], (l) => (l.heardAfter = null));
    expect(last).toEqual({ step: 'silent' });
    expect(link.scanning).toBe(false);
  });
  it('explains permission and Bluetooth being off', async () => {
    for (const ready of ['denied', 'off', 'unsupported'] as const) expect((await weigh([], (l) => (l.ready = ready))).last).toEqual({ step: ready });
  });
  it('lets go and says nothing more when the screen is closed', async () => {
    const { seen, link, over } = await weigh(NORMAL, undefined, (r, s) => s.step === 'weighing' && s.steady && r.stop());
    expect(over).toBe(true);
    expect(seen.some((s) => s.step === 'done')).toBe(false);
    expect(link.open_).toBe(false);
  });
  it('passes on older weigh-ins', async () => {
    const at = Date.UTC(2026, 2, 1, 7);
    const { last } = await weigh([[100, hello()], [200, stored(71, at)[0]], [300, stored(71, at)[1]], ...NORMAL.slice(1)]);
    expect(last).toMatchObject({ reading: { kg: 70 }, stored: [{ kg: 71, at, ohms: 500 }] });
  });
});

describe('older weigh-ins on a shared scale', () => {
  const now = Date.UTC(2026, 2, 2, 12);
  const mine = (lb: number, at = now): BioEntry => ({ id: `t-${at}`, metric: 'weight', value: lb, at: new Date(at).toISOString() });
  const data = (entries: BioEntry[]): BioData => ({ v: 1, custom: [], entries });
  const day = 86400000;
  const list = [
    { kg: 70.5, at: now - day, ohms: 500 },
    { kg: 35, at: now - 2 * day }, // A child in the house.
    { kg: 70.2, at: Date.UTC(2001, 0, 1) }, // The scale's clock was wrong.
    { kg: 70.2, at: now + day },
  ];
  it('offers only this person’s, and nobody’s before their weight is known', () => {
    expect(storedForYou(ADA, data([mine(154.3)]), list, [], now).map((w) => w.at)).toEqual([new Date(now - day).toISOString()]);
    expect(storedForYou(ADA, data([]), list, [], now)).toEqual([]);
  });
  it('doesn’t offer one that is saved or was turned down', () => {
    const at = new Date(now - day).toISOString();
    expect(storedForYou(ADA, data([mine(154.3), mine(155.4, now - day + 60_000)]), list, [], now)).toEqual([]);
    expect(storedForYou(ADA, data([mine(154.3)]), list, [at], now)).toEqual([]);
  });
  it('says how the weight has moved', () => {
    expect(sinceLast(null, 150)).toBeNull();
    expect(sinceLast(mine(151), 150.04)).toMatch(/^Down 1 lb since /);
    expect(sinceLast(mine(149.5), 150)).toMatch(/^Up 0\.5 lb since /);
    expect(sinceLast(mine(150), 150.02)).toMatch(/^The same as /);
  });
});

jest.mock('../local-storage', () => ({}));
jest.mock('../firebase', () => ({ firebase: null }));
jest.mock('firebase/firestore', () => ({}));

describe('what the scale is told about you', () => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  });
  const store = { userId: 'local', social: false } as Store;

  it('is kept, checked and used with the age from About you first', async () => {
    expect(await loadScaleProfile(store)).toBeNull();
    await saveScaleProfile(store, { male: false, heightCm: 165, birthYear: 1986 });
    const p = await loadScaleProfile(store);
    const now = new Date(2026, 5, 1);
    expect(scaleBody(p, null, now)).toEqual({ male: false, heightCm: 165, age: 40 });
    expect(scaleBody(p, 1990, now)?.age).toBe(36);
    expect(scaleBody({ male: true, heightCm: 180 }, null, now)).toBeNull();
    kept.set('valere.scale.local', '{"male":"yes","heightCm":165}');
    expect(await loadScaleProfile(store)).toBeNull();
  });
  it('goes when health data is deleted', async () => {
    await saveScaleProfile(store, { male: false, heightCm: 165 });
    rememberScaleUsed('local');
    skipWeighIns('local', ['2026-03-01T07:00:00.000Z']);
    expect(skippedWeighIns('local')).toHaveLength(1);
    await deleteAllHealthData(store);
    expect([...kept.keys()]).toEqual([]);
  });
});
