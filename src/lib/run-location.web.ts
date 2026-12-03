// GPS for a run in a browser. Off in every released build: a browser only
// reports location while the page is open and on screen, which is no use on a
// run. It exists so the run screen can be tested end to end in a browser with
// a made-up location, and is compiled in only when a build is made with
// EXPO_PUBLIC_RUN_GPS_WEB=1. No build profile or workflow in this repo sets
// that, so in production this file says "not available" and nothing else in
// it can run.
import type { Fix, GpsAnswer } from './run-gps';

const ENABLED = process.env.EXPO_PUBLIC_RUN_GPS_WEB === '1';

let watchId: number | null = null;
/** Every start and stop takes the next number, so a start that was overtaken while it waited knows (see run-location.ts). */
let latest = 0;

function clearWatch(): void {
  if (watchId !== null && typeof navigator !== 'undefined') navigator.geolocation?.clearWatch(watchId);
  watchId = null;
}

export function isAvailable(): boolean {
  return ENABLED && typeof navigator !== 'undefined' && !!navigator.geolocation;
}

/** A browser cannot be asked "would you say yes?" reliably, so until asked the answer is "ask". */
export async function check(): Promise<GpsAnswer> {
  if (!isAvailable()) return 'unavailable';
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' });
    if (p?.state === 'granted') return 'ok';
    if (p?.state === 'denied') return 'blocked';
  } catch {
    // No permissions API: ask.
  }
  return 'ask';
}

export async function request(): Promise<GpsAnswer> {
  if (!isAvailable()) return 'unavailable';
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve('ok'),
      (e) => resolve(e.code === e.PERMISSION_DENIED ? 'denied' : 'ok'),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  });
}

export async function startTracking(onFixes: (fixes: Fix[]) => void, { ask = false }: { ask?: boolean } = {}): Promise<GpsAnswer> {
  if (!isAvailable()) return 'unavailable';
  const mine = ++latest;
  clearWatch();
  let state = await check();
  if (mine !== latest) return 'cancelled';
  if (state === 'ask' && ask) {
    state = await request();
    if (mine !== latest) return 'cancelled';
  }
  if (state !== 'ok' && state !== 'ask') return state;
  try {
    watchId = navigator.geolocation.watchPosition(
      // A watch that has been overtaken delivers nothing, even before the browser has cleared it.
      (p) => {
        if (mine === latest) onFixes([{ t: p.timestamp, lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, speed: p.coords.speed }]);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 0 },
    );
    return 'ok';
  } catch {
    return 'failed';
  }
}

export async function stopTracking(): Promise<void> {
  latest++;
  clearWatch();
}

export function openSettings(): void {}
