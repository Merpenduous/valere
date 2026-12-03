// A sample of whole running programs, lived a week at a time through the real
// on-device store and checked by the shared end-to-end checker
// (testing/run-sim.ts). The same checker is what the full sweep of every
// goal, ability, runs a week, profile, race date and history is run with; this
// is a few dozen of those programs, chosen to cover each kind of history, so
// the rules stay kept between sweeps.
import { describe, expect, it, jest } from '@jest/globals';

import { LocalStore } from '../store';
import { runLib } from '../testing/run-lib';
import { memStore, simulate, type SimOptions } from '../testing/run-sim';

// The phone's storage, kept in memory for the test (as in store.test.ts).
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
jest.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: {} }) }));
// No backend, as in demo mode.
jest.mock('../firebase', () => ({ firebase: null, backendConfigured: false }));

type Program = Pick<SimOptions, 'goal' | 'ability' | 'rpw' | 'raceWeeks' | 'raceDow' | 'mod' | 'pattern'> & Partial<SimOptions>;

/** Classes that are counted for the record and are not broken rules (see the head of run-sim.ts). */
const forTheRecord = (key: string) => key.startsWith('INFO') || key.startsWith('REF');

async function live(programs: Program[], makeStore: (L: Record<string, unknown>) => unknown): Promise<{ broken: string[]; seen: Map<string, number>; weeks: number }> {
  const L = runLib();
  const broken: string[] = [];
  const seen = new Map<string, number>();
  let weeks = 0;
  let seed = 9000;
  for (const p of programs) {
    const opts: SimOptions = { seed: seed++, weeks: 34, start: '2026-01-05', ...p };
    kept.clear();
    const res = await simulate(L, () => makeStore(L), opts, (key, detail) => {
      seen.set(key, (seen.get(key) ?? 0) + 1);
      if (!forTheRecord(key)) broken.push(`${key} :: ${detail.slice(0, 260)}`);
    });
    if (!('skipped' in res)) weeks += opts.weeks ?? 0;
  }
  return { broken, seen, weeks };
}

describe('whole running programs keep the rules, week after week', () => {
  // One of each kind of history, across the goals: every run done; runs missed and cut short and weeks that feel hard;
  // anything at all (late opens, edits part-way through the week, the program stopped and started, failed saves);
  // the app first opened on a Friday or a Sunday every week; the week edited on a Tuesday; one easy run missed every week.
  const programs: Program[] = [
    { goal: 'first_5k', ability: 'none', rpw: 3, raceWeeks: null, raceDow: 5, mod: 'normal', pattern: 'perfect' },
    { goal: 'first_5k', ability: 'run_5min', rpw: 3, raceWeeks: 9, raceDow: 6, mod: 'age60', pattern: 'random' },
    { goal: '5k', ability: 'none', rpw: 4, raceWeeks: null, raceDow: 5, mod: 'normal', pattern: 'random' },
    { goal: '5k', ability: 'run_15min', rpw: 3, raceWeeks: 13, raceDow: 2, mod: 'knees', pattern: 'struggling' },
    { goal: '5k', ability: 'run_30min', rpw: 4, raceWeeks: 9, raceDow: 6, mod: 'age60', pattern: 'perfect' },
    { goal: '5k', ability: 'run_30min', rpw: 3, raceWeeks: 6, raceDow: 0, mod: 'normal', pattern: 'lateopen' },
    { goal: '5k', ability: 'run_60min', rpw: 4, raceWeeks: 4, raceDow: 3, mod: 'age14', pattern: 'random' },
    { goal: '10k', ability: 'none', rpw: 4, raceWeeks: 20, raceDow: 0, mod: 'normal', pattern: 'perfect' },
    { goal: '10k', ability: 'run_5min', rpw: 3, raceWeeks: 6, raceDow: 2, mod: 'knees', pattern: 'random' },
    { goal: '10k', ability: 'run_30min', rpw: 3, raceWeeks: null, raceDow: 5, mod: 'normal', pattern: 'missone' },
    { goal: '10k', ability: 'run_30min', rpw: 4, raceWeeks: 13, raceDow: 5, mod: 'normal', pattern: 'midedit' },
    { goal: '10k', ability: 'run_30min', rpw: 4, raceWeeks: 6, raceDow: 0, mod: 'knees', pattern: 'random' },
    { goal: '10k', ability: 'run_30min', rpw: 3, raceWeeks: 9, raceDow: 4, mod: 'normal', pattern: 'lateopen', openDow: 6 },
    { goal: '10k', ability: 'run_60min', rpw: 4, raceWeeks: 4, raceDow: 3, mod: 'age14', pattern: 'random' },
    { goal: '10k', ability: 'run_60min', rpw: 3, raceWeeks: 2, raceDow: 6, mod: 'age60', pattern: 'struggling' },
    { goal: 'half', ability: 'run_30min', rpw: 3, raceWeeks: null, raceDow: 5, mod: 'normal', pattern: 'perfect', weeks: 30 },
    { goal: 'half', ability: 'run_30min', rpw: 4, raceWeeks: 20, raceDow: 4, mod: 'normal', pattern: 'random' },
    { goal: 'half', ability: 'run_30min', rpw: 3, raceWeeks: 13, raceDow: 6, mod: 'normal', pattern: 'midedit', eventDow: 1 },
    { goal: 'half', ability: 'run_60min', rpw: 4, raceWeeks: 2, raceDow: 2, mod: 'normal', pattern: 'random' },
    { goal: 'half', ability: 'run_60min', rpw: 3, raceWeeks: 9, raceDow: 3, mod: 'age60', pattern: 'random', weeks: 42 },
    { goal: 'half', ability: 'run_60min', rpw: 4, raceWeeks: 13, raceDow: 3, mod: 'age14', pattern: 'lateopen' },
    { goal: 'half', ability: 'run_60min', rpw: 3, raceWeeks: 20, raceDow: 5, mod: 'knees', pattern: 'missone', weeks: 40 },
    // Time off in the middle: three weeks, and nine weeks, with the app opened and not.
    { goal: '10k', ability: 'run_30min', rpw: 3, raceWeeks: null, raceDow: 5, mod: 'normal', pattern: 'perfect', offAt: 8, offWeeks: 3 },
    { goal: 'half', ability: 'run_60min', rpw: 4, raceWeeks: null, raceDow: 5, mod: 'normal', pattern: 'perfect', offAt: 10, offWeeks: 9, openEvery: true },
    { goal: '5k', ability: 'none', rpw: 3, raceWeeks: null, raceDow: 5, mod: 'normal', pattern: 'alleasy', offAt: 6, offWeeks: 5 },
  ];

  it('through the real on-device store', async () => {
    const { broken, seen, weeks } = await live(programs, () => new LocalStore());
    expect(broken.slice(0, 10)).toEqual([]);
    expect(weeks).toBeGreaterThan(800);
    // The sample really does go through the situations the rules are about.
    const met = [...seen.keys()].join('\n');
    expect(met).toMatch(/INFO run left off, with a visible note \[first opened on Fri\]/);
    expect(met).toMatch(/INFO run left off, with a visible note \[mid-week edit\]/);
    expect(met).toMatch(/INFO week with runs left off by the app, every offered run done: the program moves on/);
    expect(met).toMatch(/INFO run already done on a day that is blacked out/);
    expect(met).toMatch(/INFO race week is >110% only because of race day itself/);
  });

  it('and with saves that fail part-way, through a store that can be made to fail', async () => {
    const random = programs.filter((p) => p.pattern === 'random').map((p) => ({ ...p, inject: true }));
    const { broken } = await live(random, (L) => memStore(L));
    expect(broken.slice(0, 10)).toEqual([]);
  });
});
