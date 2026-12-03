// Starting and stopping location for a run, with the phone's location library
// replaced by one whose answers arrive when the test says. What matters here:
// location is never left on, and never keeps a listener, once it was stopped.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { Fix } from '../run-gps';

type Fn = (...args: any[]) => any;
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const GRANTED = { granted: true, status: 'granted', canAskAgain: true };
const NOT_ASKED = { granted: false, status: 'undetermined', canAskAgain: true };
const DENIED = { granted: false, status: 'denied', canAskAgain: true };

/** The phone, as the test sees it. `mock` in the name lets jest.mock read it. */
const mockPhone = {
  on: false,
  starts: 0,
  stops: 0,
  task: null as Fn | null,
  /** When set, the next permission check / request / start waits for the test to let it go. */
  holdCheck: null as Deferred<unknown> | null,
  holdRequest: null as Deferred<unknown> | null,
  holdStart: null as Deferred<void> | null,
  permission: GRANTED as unknown,
  requests: 0,
};

jest.mock('react-native', () => ({
  Platform: { OS: 'ios', Version: 18 },
  Linking: { openSettings: async () => {} },
  PermissionsAndroid: { request: async () => 'granted', PERMISSIONS: {} },
}));
jest.mock('expo-task-manager', () => ({
  defineTask: (_name: string, fn: Fn) => {
    mockPhone.task = fn;
  },
}));
jest.mock('expo-location', () => ({
  Accuracy: { Highest: 5 },
  ActivityType: { Fitness: 3 },
  hasServicesEnabledAsync: async () => true,
  getForegroundPermissionsAsync: () => {
    const hold = mockPhone.holdCheck;
    mockPhone.holdCheck = null;
    return hold ? hold.promise : Promise.resolve(mockPhone.permission);
  },
  requestForegroundPermissionsAsync: () => {
    mockPhone.requests++;
    const hold = mockPhone.holdRequest;
    mockPhone.holdRequest = null;
    return hold ? hold.promise : Promise.resolve(mockPhone.permission);
  },
  hasStartedLocationUpdatesAsync: async () => mockPhone.on,
  startLocationUpdatesAsync: async () => {
    const hold = mockPhone.holdStart;
    mockPhone.holdStart = null;
    if (hold) await hold.promise;
    mockPhone.on = true;
    mockPhone.starts++;
  },
  stopLocationUpdatesAsync: async () => {
    mockPhone.on = false;
    mockPhone.stops++;
  },
}));

// Loaded here, not imported at the top: the module registers its task with the phone as it loads, and the phone
// above has to exist first.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { startTracking, stopTracking } = require('../run-location') as typeof import('../run-location');

const tick = () => new Promise((r) => setTimeout(r, 0));
/** The phone hands the app one fix, as it does while location is on. */
async function deliver() {
  await mockPhone.task?.({ data: { locations: [{ timestamp: 1, coords: { latitude: 37, longitude: -86, accuracy: 5, speed: 2.5 } }] } });
  await tick();
}

beforeEach(async () => {
  await stopTracking();
  Object.assign(mockPhone, { on: false, starts: 0, stops: 0, holdCheck: null, holdRequest: null, holdStart: null, permission: GRANTED, requests: 0 });
});

describe('starting and stopping location', () => {
  it('starts, delivers fixes (with the phone’s speed) to the listener, and stops', async () => {
    const got: unknown[] = [];
    expect(await startTracking((f: Fix[]) => got.push(...f))).toBe('ok');
    expect(mockPhone.on).toBe(true);
    await deliver();
    expect(got).toEqual([{ t: 1, lat: 37, lon: -86, acc: 5, speed: 2.5 }]);
    await stopTracking();
    expect(mockPhone.on).toBe(false);
    await deliver();
    expect(got).toHaveLength(1);
  });

  it('stopped while the permission check is still out: nothing starts and nothing listens (the reviewer’s case)', async () => {
    const got: unknown[] = [];
    const check = deferred<unknown>();
    mockPhone.holdCheck = check;
    const starting = startTracking((f: Fix[]) => got.push(...f));
    await tick();
    // The screen is left, or the run discarded or finished, before the phone has answered.
    await stopTracking();
    expect(mockPhone.on).toBe(false);
    check.resolve(GRANTED);
    expect(await starting).toBe('cancelled');
    expect(mockPhone.on).toBe(false);
    expect(mockPhone.starts).toBe(0);
    await deliver();
    expect(got).toHaveLength(0);
    expect(mockPhone.on).toBe(false);
  });

  it('stopped while the phone is being asked for permission: the answer starts nothing', async () => {
    const got: unknown[] = [];
    mockPhone.permission = NOT_ASKED;
    const asking = deferred<unknown>();
    mockPhone.holdRequest = asking;
    const starting = startTracking((f: Fix[]) => got.push(...f), { ask: true });
    await tick();
    expect(mockPhone.requests).toBe(1);
    await stopTracking();
    // They tap "Allow" on a screen that is no longer there.
    asking.resolve(GRANTED);
    expect(await starting).toBe('cancelled');
    expect(mockPhone.starts).toBe(0);
    expect(mockPhone.on).toBe(false);
  });

  it('stopped while the phone is switching location on: it goes straight off again', async () => {
    const got: unknown[] = [];
    const switching = deferred<void>();
    mockPhone.holdStart = switching;
    const starting = startTracking((f: Fix[]) => got.push(...f));
    await tick();
    await stopTracking();
    // The stop found nothing to stop yet. Then the phone finishes starting.
    switching.resolve();
    expect(await starting).toBe('cancelled');
    expect(mockPhone.starts).toBe(1);
    expect(mockPhone.on).toBe(false);
    await deliver();
    expect(got).toHaveLength(0);
  });

  it('stop, then start again, while an earlier start is still out: only the last start is live', async () => {
    const first: unknown[] = [];
    const second: unknown[] = [];
    const slow = deferred<unknown>();
    mockPhone.holdCheck = slow;
    const a = startTracking((f: Fix[]) => first.push(...f));
    await tick();
    await stopTracking();
    const b = startTracking((f: Fix[]) => second.push(...f));
    expect(await b).toBe('ok');
    slow.resolve(GRANTED);
    expect(await a).toBe('cancelled');
    // The overtaken start must not switch off what the later one switched on.
    expect(mockPhone.on).toBe(true);
    await deliver();
    expect(first).toHaveLength(0);
    expect(second).toHaveLength(1);
    await stopTracking();
    expect(mockPhone.on).toBe(false);
  });

  it('started twice: the first start’s listener hears nothing more, whichever answer comes back first', async () => {
    const first: unknown[] = [];
    const second: unknown[] = [];
    const slow = deferred<void>();
    mockPhone.holdStart = slow;
    const a = startTracking((f: Fix[]) => first.push(...f));
    await tick();
    const b = startTracking((f: Fix[]) => second.push(...f));
    expect(await b).toBe('ok');
    slow.resolve();
    expect(await a).toBe('cancelled');
    expect(mockPhone.on).toBe(true);
    await deliver();
    expect(first).toHaveLength(0);
    expect(second).toHaveLength(1);
    // And a plain second start after the first has settled.
    const third: unknown[] = [];
    expect(await startTracking((f: Fix[]) => third.push(...f))).toBe('ok');
    await deliver();
    expect(second).toHaveLength(1);
    expect(third).toHaveLength(1);
    await stopTracking();
    await deliver();
    expect(third).toHaveLength(1);
    expect(mockPhone.on).toBe(false);
  });

  it('a start that is refused leaves location off, even if an earlier start had it on', async () => {
    expect(await startTracking(() => {})).toBe('ok');
    expect(mockPhone.on).toBe(true);
    mockPhone.permission = DENIED;
    expect(await startTracking(() => {})).toBe('denied');
    expect(mockPhone.on).toBe(false);
  });

  it('does not ask for permission unless told to, and a phone that says no starts nothing', async () => {
    mockPhone.permission = NOT_ASKED;
    expect(await startTracking(() => {})).toBe('ask');
    expect(mockPhone.requests).toBe(0);
    mockPhone.permission = DENIED;
    expect(await startTracking(() => {}, { ask: true })).toBe('denied');
    expect(mockPhone.on).toBe(false);
  });

  it('stopping any number of times with nothing running is harmless', async () => {
    await stopTracking();
    await stopTracking();
    expect(mockPhone.on).toBe(false);
    expect(mockPhone.starts).toBe(0);
  });
});
