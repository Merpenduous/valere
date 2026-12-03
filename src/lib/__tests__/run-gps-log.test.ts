// A GPS-measured run on its way to being saved: the form, the entry, the draft
// kept on the phone, and the promises about location that must stay true.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { cleanEntry, fromForm } from '../cardio';
import { cleanRunDraft, loadRunDraft, loadRunGpsChoice, type RunDraft, runDraftKey, runGpsKey, saveRunDraft, saveRunGpsChoice } from '../run-draft';
import { addFix, type Fix, type GpsState, initial, METERS_PER_MILE, toDraft } from '../run-gps';
import { gpsRunEntry, gpsRunForm, splitText, timerRunForm } from '../run-log';
import { planRunWeek } from '../run-program';
import { pause, start, summarise } from '../run-timer';
import type { CardioEntry, RunnerProfile } from '../types';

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
beforeEach(() => kept.clear());

const runner: RunnerProfile = { goal: 'first_5k', ability: 'none', runsPerWeek: 3, surface: 'outdoor', startedOn: '2026-11-16', step: 0, stepWeek: '2026-11-16' };
const run = planRunWeek(runner, null, new Date(2026, 10, 16, 9, 0)).runs[0];

const T0 = Date.parse('2026-11-18T11:00:00Z');
const M_PER_DEG = (6_371_008.8 * Math.PI) / 180;
const LAT = 36.9;
const LON = -86.4;

/** A run north from a known spot at `mps` for `sec` seconds, one fix a second, clock unpaused. */
function tracked(mps: number, sec: number): GpsState {
  let s = initial();
  for (let i = 0; i <= sec; i++) {
    const f: Fix = { t: T0 + i * 1000, lat: LAT + (mps * i) / M_PER_DEG, lon: LON, acc: 5 };
    s = addFix(s, f, i * 1000, false);
  }
  return s;
}

const clock = pause(start(T0), T0 + 2040_000);
const summary = summarise(run, clock, T0 + 2040_000);

describe('gpsRunForm', () => {
  it('is the timer form with the distance, splits and moving time GPS measured', () => {
    const gps = tracked(3, 2040);
    const form = gpsRunForm(run, 'outdoor', summary, gps);
    const timer = timerRunForm(run, 'outdoor', summary);
    expect(form.time).toBe(timer.time);
    expect(form.machine).toBe('outdoor');
    expect(Number(form.values.distance)).toBeCloseTo((3 * 2040) / METERS_PER_MILE, 1);
    expect(form.values.distance).toMatch(/^\d+\.\d\d$/);
    expect(form.run).toMatchObject({ kind: run.kind, source: 'gps', stepsDone: summary.stepsDone, stepsTotal: summary.stepsTotal });
    expect(form.run?.splits).toHaveLength(3);
    expect(form.run?.splits?.map((s) => s.mi)).toEqual([1, 2, 3]);
    expect(form.run?.movingSec).toBeLessThanOrEqual(summary.movingSec);
    expect(form.run?.movingSec).toBeGreaterThan(summary.movingSec - 15);
  });

  it('survives the same checks every saved run goes through', () => {
    const form = gpsRunForm(run, 'outdoor', summary, tracked(3, 2040));
    const res = fromForm(form);
    if ('error' in res) throw new Error(res.error);
    const clean = cleanEntry(res.entry);
    expect(clean.run?.source).toBe('gps');
    expect(clean.run?.splits).toHaveLength(3);
    expect(clean.distance).toBeCloseTo(3.8, 1);
    expect(clean.durationSec).toBe(2040);
  });

  it('holds nothing that says where the run was', () => {
    const form = gpsRunForm(run, 'outdoor', summary, tracked(3, 2040));
    const text = JSON.stringify(form);
    expect(text).not.toMatch(/lat|lon|coord|anchor|route/i);
    expect(text).not.toContain('36.9');
    expect(text).not.toContain('86.4');
  });

  it('falls back to a plain timed run when GPS measured next to nothing, or was never on', () => {
    const timer = timerRunForm(run, 'outdoor', summary);
    expect(gpsRunForm(run, 'outdoor', summary, null)).toEqual(timer);
    expect(gpsRunForm(run, 'outdoor', summary, initial())).toEqual(timer);
    expect(gpsRunForm(run, 'outdoor', summary, tracked(1, 30))).toEqual(timer);
  });

  it('never claims more moving time than the timer saw', () => {
    const gps = { ...tracked(3, 600), movingMs: 9_999_000 };
    expect(gpsRunForm(run, 'outdoor', summary, gps).run?.movingSec).toBe(summary.movingSec);
  });
});

describe('gpsRunEntry', () => {
  const form = gpsRunForm(run, 'outdoor', summary, tracked(3, 2040));
  const measured = form.values.distance as string;
  const entryOf = (distance: string): CardioEntry => {
    const res = fromForm({ ...form, values: { ...form.values, distance } });
    if ('error' in res) throw new Error(res.error);
    return res.entry;
  };

  it('keeps the splits while the distance is the one GPS measured', () => {
    const e = gpsRunEntry(entryOf(measured), measured);
    expect(e.run?.source).toBe('gps');
    expect(e.run?.splits).toHaveLength(3);
  });

  it('treats the same distance typed another way as unchanged', () => {
    expect(gpsRunEntry(entryOf(String(Number(measured))), measured).run?.splits).toHaveLength(3);
  });

  it('drops the splits once the distance is changed by hand', () => {
    const e = gpsRunEntry(entryOf('4.1'), measured);
    expect(e.distance).toBe(4.1);
    expect(e.run?.source).toBe('gps');
    expect(e.run && 'splits' in e.run).toBe(false);
    expect(e.run?.movingSec).toBeDefined();
  });

  it('is a plain timed run once the distance is taken out', () => {
    const e = gpsRunEntry(entryOf(''), measured);
    expect(e.distance).toBeUndefined();
    expect(e.run?.source).toBe('timer');
    expect(e.run && 'splits' in e.run).toBe(false);
  });

  it('leaves timed and typed runs alone', () => {
    const res = fromForm({ ...timerRunForm(run, 'outdoor', summary), values: { distance: '2' } });
    if ('error' in res) throw new Error(res.error);
    expect(gpsRunEntry(res.entry, null)).toBe(res.entry);
  });
});

describe('splitText', () => {
  it('writes seconds as minutes and seconds', () => {
    expect(splitText(702)).toBe('11:42');
    expect(splitText(536.4)).toBe('8:56');
    expect(splitText(59.6)).toBe('1:00');
    expect(splitText(-3)).toBe('0:00');
  });
});

describe('the draft of a run being measured', () => {
  const now = T0 + 700_000;
  const base: RunDraft = {
    v: 1,
    planDayId: 'day-2',
    run,
    clock: start(T0),
    machine: 'outdoor',
    baseSessionId: null,
    savedAt: new Date(now).toISOString(),
  };
  const gps = tracked(3, 700);

  it('keeps the totals and reads them back', () => {
    saveRunDraft('me', 'me', { ...base, v: 2, gps: toDraft(gps) });
    const back = loadRunDraft('me', 'me', 'day-2', now);
    expect(back?.v).toBe(2);
    expect(back?.gps).toEqual(toDraft(gps));
  });

  it('writes no position to the phone', () => {
    saveRunDraft('me', 'me', { ...base, v: 2, gps: toDraft(gps) });
    const raw = kept.get(runDraftKey('me', 'me')) as string;
    const stored = JSON.parse(raw);
    expect(Object.keys(stored.gps).sort()).toEqual(['distM', 'gapMs', 'gaps', 'movingMs', 'partial', 'restarts', 'splitStartMs', 'splits']);
    expect(raw).not.toMatch(/"lat|"lon|coord|anchor|"prev|smooth|route/i);
    expect(raw).not.toContain('36.9');
    expect(raw).not.toContain('86.4');
  });

  it('strips a position someone slipped into a stored draft', () => {
    const d = cleanRunDraft({ ...base, v: 2, gps: { ...toDraft(gps), lat: LAT, lon: LON, anchor: { lat: LAT, lon: LON } }, lat: LAT }, now);
    expect(JSON.stringify(d)).not.toMatch(/"lat|"lon|anchor/);
    expect(d?.gps?.distM).toBeCloseTo(gps.distM, 0);
  });

  it('still reads a draft from before GPS, and a timer draft never grows GPS totals', () => {
    expect(cleanRunDraft(base, now)).toEqual(base);
    expect(cleanRunDraft({ ...base, gps: toDraft(gps) }, now)).toEqual(base);
  });

  it('keeps the timer when the GPS part is damaged', () => {
    const d = cleanRunDraft({ ...base, v: 2, gps: { distM: 'far' } }, now);
    expect(d).toEqual(base);
  });

  it('remembers the choice to use GPS, off until chosen', () => {
    expect(loadRunGpsChoice('me')).toBe(false);
    saveRunGpsChoice('me', true);
    expect(loadRunGpsChoice('me')).toBe(true);
    saveRunGpsChoice('me', false);
    expect(loadRunGpsChoice('me')).toBe(false);
  });

  it('keeps the choice per person: turning GPS on does not turn it on for whoever signs in next on the same phone', () => {
    saveRunGpsChoice('me', true);
    expect(loadRunGpsChoice('me')).toBe(true);
    expect(loadRunGpsChoice('ben')).toBe(false);
    saveRunGpsChoice('ben', true);
    saveRunGpsChoice('me', false);
    expect(loadRunGpsChoice('ben')).toBe(true);
    expect(loadRunGpsChoice('me')).toBe(false);
    // Nobody signed in: nothing is read or written.
    saveRunGpsChoice('', true);
    expect(loadRunGpsChoice('')).toBe(false);
    // Kept under a "valere." key, so it goes with everything else when an account is deleted. Nothing device-wide is left.
    expect(runGpsKey('me')).toBe('valere.runGps.me');
    expect(localStorage.getItem('valere.runGps')).toBeNull();
  });
});

// ---------- Promises about location, checked against the source itself ----------

// Jest runs from the project root. Node's own modules, typed by hand: the app itself has no use for Node's types.
const { readdirSync, readFileSync, statSync } = jest.requireActual('fs') as {
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
};
const ROOT = '.';
const join = (...parts: string[]) => parts.join('/');

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') sourceFiles(path, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

describe('location promises', () => {
  const files = [...sourceFiles(join(ROOT, 'src')), join(ROOT, 'app.config.ts')];
  const read = (path: string) => readFileSync(path, 'utf8');
  /** Code only: a comment may say what the app never does. */
  const code = (path: string) =>
    read(path)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

  it('never asks for "Always" / background location anywhere in the app', () => {
    for (const f of files) {
      // The one place the permission may be named is the list of permissions the build is told to strip out.
      const text = code(f).replace(/blockedPermissions:\s*\[[^\]]*\]/g, '');
      expect({ f, hit: /requestBackgroundPermissionsAsync|requestPermissionsAsync\(|ACCESS_BACKGROUND_LOCATION/.test(text) }).toEqual({ f, hit: false });
      expect({ f, hit: /isAndroidBackgroundLocationEnabled:\s*true/.test(text) }).toEqual({ f, hit: false });
    }
  });

  it('configures the build for while-in-use only', () => {
    const config = code(join(ROOT, 'app.config.ts'));
    expect(config).toMatch(/isAndroidBackgroundLocationEnabled:\s*false/);
    expect(config).toMatch(/isAndroidForegroundServiceEnabled:\s*true/);
    expect(config).toMatch(/isIosBackgroundLocationEnabled:\s*true/);
    expect(config).toMatch(/motionUsagePermission:\s*false/);
    expect(config).toMatch(/locationAlwaysPermission:\s*false/);
    expect(config).toMatch(/blockedPermissions:\s*\[[^\]]*ACCESS_BACKGROUND_LOCATION[^\]]*RECEIVE_BOOT_COMPLETED/);
  });

  it('touches the location library in the two wrapper files only', () => {
    const users = files.filter((f) => /expo-location|expo-task-manager|navigator\.geolocation/.test(code(f))).map((f) => f.slice(ROOT.length + 1));
    expect(users.sort()).toEqual(['app.config.ts', 'src/lib/run-location-task.ts', 'src/lib/run-location.web.ts']);
  });

  it('keeps the files that see coordinates away from storage, logs and the network', () => {
    for (const name of ['run-gps.ts', 'run-location.ts', 'run-location.web.ts', 'run-location-task.ts']) {
      const text = code(join(ROOT, 'src', 'lib', name));
      expect({ name, hit: /console\.|localStorage|AsyncStorage|fetch\(|XMLHttpRequest|firebase|firestore|sendBeacon|WebSocket|\.\/store|expo-sqlite|expo-file-system/.test(text) }).toEqual({
        name,
        hit: false,
      });
    }
  });

  it('keeps the maths free of anything native', () => {
    expect(code(join(ROOT, 'src', 'lib', 'run-gps.ts'))).not.toMatch(/\bimport\b|\brequire\(|Date\.now/);
  });
});
