import { describe, expect, it, jest } from '@jest/globals';

import { type BioData, type BioEntry, METRICS } from '../biometrics';
import { bioStoreFor } from '../biometrics-store';
import type { Store } from '../store';
import { lastWeight, looksLikeYou, newReadings, readWeighIns, sameWeighIn, WeighInFileError, type WeighIn, weighInEntries } from '../weigh-in';

jest.mock('../local-storage', () => ({}));
jest.mock('../firebase', () => ({ firebase: null }));
jest.mock('firebase/firestore', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
});

// Every number and name here is made up.
const data = (entries: BioEntry[] = []): BioData => ({ v: 1, entries, custom: [] });
const w = (at: string, weightLb: number, more: Partial<WeighIn> = {}): WeighIn => ({ at, weightLb, ...more });
const full = w('2026-03-02T12:00:00.000Z', 150.04, { bodyFatPct: 22.06, waterPct: 55, muscleLb: 109.8, boneLb: 7.9 });

describe('weighInEntries', () => {
  it('keeps each number as a reading Valentior already knows, rounded', () => {
    const got = weighInEntries(full);
    expect(got.map((e) => [e.metric, e.value])).toEqual([
      ['weight', 150],
      ['bodyFat', 22.1],
      ['water', 55],
      ['muscleMass', 109.8],
      ['boneMass', 7.9],
    ]);
    expect(got.every((e) => e.at === full.at && METRICS.some((m) => m.key === e.metric))).toBe(true);
  });
  it('gives the same ids for the same weigh-in, and different ones for another', () => {
    expect(weighInEntries(full).map((e) => e.id)).toEqual(weighInEntries({ ...full }).map((e) => e.id));
    const all = [...weighInEntries(full), ...weighInEntries({ ...full, at: '2026-03-02T12:00:05.000Z' })];
    expect(new Set(all.map((e) => e.id)).size).toBe(10);
  });
  it('leaves out numbers that make no sense, and everything without a weight', () => {
    expect(weighInEntries(w(full.at, 150, { bodyFatPct: 0, waterPct: NaN })).map((e) => e.metric)).toEqual(['weight']);
    expect(weighInEntries(w(full.at, 5, { bodyFatPct: 20 }))).toEqual([]);
  });
});

describe('sameWeighIn', () => {
  it('finds the readings that came together, and leaves typed ones alone', () => {
    const typed: BioEntry = { id: 'mabc123-xyz', metric: 'weight', value: 150, at: full.at };
    const all = [...weighInEntries(full), ...weighInEntries({ ...full, at: '2026-03-03T12:00:00.000Z' }), typed];
    expect(sameWeighIn(all, all[1])).toHaveLength(5);
    expect(sameWeighIn(all, typed)).toEqual([typed]);
  });
});

describe('newReadings', () => {
  it('adds nothing the second time', () => {
    const first = newReadings(data(), [full]);
    expect(first).toHaveLength(5);
    expect(newReadings(data(first), [full])).toEqual([]);
  });
  it('sees the same weigh-in a few minutes apart, even over midnight', () => {
    const saved = data(newReadings(data(), [w('2026-03-02T23:58:00.000Z', 150)]));
    expect(newReadings(saved, [w('2026-03-03T00:01:00.000Z', 150.1)])).toEqual([]);
    expect(newReadings(saved, [w('2026-03-03T00:01:00.000Z', 151)])).toHaveLength(1);
    expect(newReadings(saved, [w('2026-03-03T08:00:00.000Z', 150)])).toHaveLength(1);
  });
  it('fills in body numbers a saved weight was missing', () => {
    const saved = data(newReadings(data(), [w(full.at, 150)]));
    expect(newReadings(saved, [full]).map((e) => e.metric)).toEqual(['bodyFat', 'water', 'muscleMass', 'boneMass']);
  });
});

describe('looksLikeYou', () => {
  const last = (value: number): BioEntry => ({ id: 'a', metric: 'weight', value, at: '2026-03-02T12:00:00.000Z' });
  it('takes a normal change and questions a different person', () => {
    expect(looksLikeYou(last(150), 153, '2026-03-05T12:00:00.000Z')).toBe(true);
    expect(looksLikeYou(last(150), 120, '2026-03-05T12:00:00.000Z')).toBe(false);
    expect(looksLikeYou(last(150), 162, '2026-03-05T12:00:00.000Z')).toBe(false);
  });
  it('allows more after a long gap, but never everyone', () => {
    expect(looksLikeYou(last(150), 135, '2026-09-02T12:00:00.000Z')).toBe(true);
    expect(looksLikeYou(last(150), 100, '2030-03-02T12:00:00.000Z')).toBe(false);
  });
  it('can’t say before the first weight', () => expect(looksLikeYou(null, 150, full.at)).toBeNull());
  it('goes by the newest weight', () => {
    expect(lastWeight(data([last(150), { ...last(148), at: '2026-04-01T12:00:00.000Z' }]))?.value).toBe(148);
    expect(lastWeight(data())).toBeNull();
  });
});

describe('readWeighIns', () => {
  const HEAD =
    'date,time,person,weight_lb,weight_kg,bmi,body_fat_pct,fat_lb,lean_lb,water_pct,muscle_lb,bone_lb,calories_at_rest,heart_rate,impedance_ohm,note';
  const now = new Date(2026, 2, 10);
  const file = [
    HEAD,
    '2026-03-01,07:15:30,Robin,150.2,68.13,22.8,22.1,33.2,117.0,57.1,109.2,7.9,1516,,510.5,',
    '2026-03-02,07:20:00,Sam,82.5,37.42,17.0,,,,,,,,,601,',
    '2026-03-03,07:10:00,Robin,149.6,67.86,22.7,,,,,,,,,,could be Alex',
    '2026-03-04,07:11:00,Robin,149.9,67.99,22.7,21.9,32.8,117.1,57.3,109.3,7.9,1517,,508,stored on the scale',
    '2026-03-05,07:12:00,unknown,201.0,91.17,,,,,,,,,,,',
    'not a date,,Robin,150,68,,,,,,,,,,,',
    '2027-01-01,07:12:00,Robin,150,68,,,,,,,,,,,',
  ].join('\r\n');

  it('keeps each person apart and says what it skipped', () => {
    const got = readWeighIns(`\uFEFF${file}`, now);
    expect(got.skipped).toBe(2);
    expect(got.people.map((p) => [p.label, p.weighIns.length, p.unsure.length])).toEqual([
      ['Robin', 2, 1],
      ['Sam', 1, 0],
      ['Not recognized', 1, 0],
    ]);
    const robin = got.people[0];
    expect(robin.weighIns[0].at).toBe(new Date(2026, 2, 4, 7, 11).toISOString());
    expect(robin.weighIns[1]).toEqual({
      at: new Date(2026, 2, 1, 7, 15, 30).toISOString(),
      weightLb: 150.2,
      bodyFatPct: 22.1,
      waterPct: 57.1,
      muscleLb: 109.2,
      boneLb: 7.9,
    });
    // A child has a weight and nothing else, and it stays that way.
    expect(weighInEntries(got.people[1].weighIns[0]).map((e) => e.metric)).toEqual(['weight']);
  });
  it('never carries a name into the readings', () => {
    const got = readWeighIns(file, now).people.flatMap((p) => [...p.weighIns, ...p.unsure]).flatMap(weighInEntries);
    expect(JSON.stringify(got)).not.toMatch(/robin|sam|alex/i);
  });
  it('reads a file saved again in Excel, kilograms, and one with no names or times', () => {
    const excel = readWeighIns('date,time,weight_kg\n3/1/2026,7:15:30 AM,68', now).people[0].weighIns[0];
    expect(excel.at).toBe(new Date(2026, 2, 1, 7, 15, 30).toISOString());
    expect(excel.weightLb).toBeCloseTo(149.9, 1);
    const plain = readWeighIns('Date;Weight (lb);Body fat %\n2026-03-01;150,5;22', now).people[0];
    expect(plain.label).toBe('No name');
    expect(plain.weighIns[0]).toMatchObject({ at: new Date(2026, 2, 1, 12).toISOString(), weightLb: 150.5, bodyFatPct: 22 });
  });
  it('explains a file it can’t use', () => {
    expect(() => readWeighIns('Date,Exercise,Weight,Reps\n2026-03-01,Squat,100,5')).toThrow(WeighInFileError);
    expect(() => readWeighIns('')).toThrow(WeighInFileError);
    expect(() => readWeighIns(HEAD)).toThrow('no weigh-ins in it yet');
    expect(() => readWeighIns('date,weight_lb\nx,y')).toThrow('None of the rows');
  });
});

describe('keeping weigh-ins on the phone', () => {
  it('saves and deletes a whole weigh-in at once, and saving it again changes nothing', async () => {
    const bio = bioStoreFor({ userId: 'local', social: false } as Store);
    const entries = weighInEntries(full);
    await bio.saveMany(entries);
    await bio.saveMany(entries);
    expect((await bio.load()).entries).toHaveLength(5);
    await bio.removeMany(entries.slice(1).map((e) => e.id));
    expect((await bio.load()).entries).toEqual([entries[0]]);
  });
});
