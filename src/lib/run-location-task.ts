// The background task that receives location fixes during a run. Expo's task
// manager needs it defined once, at start-up, outside any screen (the root
// layout imports this file for that reason).
//
// A fix goes straight to whichever run screen is listening and nowhere else:
// it is not stored, not logged and not sent anywhere. With no run screen
// listening there is no run to measure, so tracking is switched off.
import type { Fix } from './run-gps';

export const RUN_LOCATION_TASK = 'valere-run-location';

type Sink = (fixes: Fix[]) => void;
let sink: Sink | null = null;

/** The run screen that wants the fixes, or null when there is none. */
export function setRunFixSink(next: Sink | null): void {
  sink = next;
}

type LocationModule = typeof import('expo-location');
type TaskManagerModule = typeof import('expo-task-manager');

// A build made before GPS was added does not have these native modules, and
// loading them throws. Such a build simply has no GPS: the timer is untouched.
let location: LocationModule | null = null;
let defined = false;
try {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const taskManager: TaskManagerModule = require('expo-task-manager');
  location = require('expo-location');
  /* eslint-enable @typescript-eslint/no-require-imports */
  taskManager.defineTask<{ locations?: { timestamp: number; coords: { latitude: number; longitude: number; accuracy: number | null; speed?: number | null } }[] }>(
    RUN_LOCATION_TASK,
    async ({ data, error }) => {
      if (!sink) {
        // Nobody is on a run. Never leave location on.
        await stopRunLocation();
        return;
      }
      if (error || !data?.locations?.length) return;
      sink(data.locations.map((l) => ({ t: l.timestamp, lat: l.coords.latitude, lon: l.coords.longitude, acc: l.coords.accuracy, speed: l.coords.speed ?? null })));
    },
  );
  defined = true;
} catch {
  location = null;
}

/** expo-location, or null on a build without it. */
export function runLocationModule(): LocationModule | null {
  return defined ? location : null;
}

/** Switch location off. Safe to call at any time, however often. */
export async function stopRunLocation(): Promise<void> {
  if (!location || !defined) return;
  try {
    if (await location.hasStartedLocationUpdatesAsync(RUN_LOCATION_TASK)) await location.stopLocationUpdatesAsync(RUN_LOCATION_TASK);
  } catch {
    // Already stopped, or never started.
  }
}

// At start-up no run screen exists yet, so anything still tracking was left over from before. Stop it.
void stopRunLocation();
