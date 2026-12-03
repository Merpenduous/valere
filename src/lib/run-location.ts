// GPS for a run on a phone: asking for permission, and starting and stopping
// location updates. Kept thin on purpose: every decision about what a fix
// means is in run-gps.ts, which has no native code and is fully tested.
//
// Permission: only ever "While Using the App" (foreground). Nothing in Valere
// asks for "Always" / background location. A run started on screen keeps
// being measured with the phone locked because iOS has the location
// background mode and Android runs a foreground service with a notification;
// neither needs the background permission.
import { Linking, PermissionsAndroid, Platform } from 'react-native';

import type { Fix, GpsAnswer } from './run-gps';
import { RUN_LOCATION_TASK, runLocationModule, setRunFixSink, stopRunLocation } from './run-location-task';

/** Whether this build can measure a run at all. */
export function isAvailable(): boolean {
  return (Platform.OS === 'ios' || Platform.OS === 'android') && runLocationModule() !== null;
}

type Permission = Awaited<ReturnType<NonNullable<ReturnType<typeof runLocationModule>>['getForegroundPermissionsAsync']>>;

function answer(p: Permission): GpsAnswer {
  if (!p.granted) return p.status === 'undetermined' ? 'ask' : p.canAskAgain ? 'denied' : 'blocked';
  // Approximate location is hundreds of metres out: every fix would be thrown away.
  if (p.ios?.accuracy === 'reduced' || p.android?.accuracy === 'coarse') return 'approximate';
  return 'ok';
}

/** Where things stand, without asking the runner anything. */
export async function check(): Promise<GpsAnswer> {
  const location = runLocationModule();
  if (!location || !isAvailable()) return 'unavailable';
  try {
    if (!(await location.hasServicesEnabledAsync())) return 'services_off';
    return answer(await location.getForegroundPermissionsAsync());
  } catch {
    return 'failed';
  }
}

/** Ask to use location while the app is in use. This is the only location permission Valere ever asks for. */
export async function request(): Promise<GpsAnswer> {
  const location = runLocationModule();
  if (!location || !isAvailable()) return 'unavailable';
  try {
    if (!(await location.hasServicesEnabledAsync())) return 'services_off';
    const res = answer(await location.requestForegroundPermissionsAsync());
    if (res === 'ok') await askForNotification();
    return res;
  } catch {
    return 'failed';
  }
}

/**
 * Android 13 and later hide the "measuring your run" notification unless
 * notifications are allowed. Saying no does not stop the run being measured.
 */
async function askForNotification(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
  try {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  } catch {
    // Not worth failing a run over.
  }
}

// Starting takes a while (the phone is asked about permission, then asked to
// start), and the run screen can be left, or the run finished, at any point in
// it. Every start and stop takes the next number here, and a start that finds
// a later number once it gets an answer knows it was overtaken: stopping
// always wins, and of two starts the later one does.
let latest = 0;
/** The start that location is on for, or is being switched on for. Null once stopped. */
let owner: number | null = null;

/**
 * Start measuring. Must be called while the app is on screen (Android will
 * not start the service otherwise). Fixes go to `onFixes` and nowhere else.
 * With `ask`, a phone that has not been asked for location yet is asked
 * first. If `stopTracking` (or another start) is called before this one has
 * finished, this one comes to nothing: it answers 'cancelled', its `onFixes`
 * is never called, and it leaves location off unless the later start has it.
 * These settings are engineering defaults, to be tuned on real phones.
 */
export async function startTracking(onFixes: (fixes: Fix[]) => void, { ask = false }: { ask?: boolean } = {}): Promise<GpsAnswer> {
  const mine = ++latest;
  // From here on, whoever was listening before gets nothing more (see the listener below).
  owner = mine;
  const overtaken = () => mine !== latest;
  /** Leave without measuring: location is switched off unless a later start now has it. */
  const leave = async (res: GpsAnswer): Promise<GpsAnswer> => {
    if (owner === mine) owner = null;
    if (owner === null) {
      setRunFixSink(null);
      await stopRunLocation();
    }
    return res;
  };
  const location = runLocationModule();
  let state = await check();
  if (overtaken()) return leave('cancelled');
  if (state === 'ask' && ask) {
    state = await request();
    if (overtaken()) return leave('cancelled');
  }
  if (!location || state !== 'ok') return leave(state);
  try {
    // Only the start that location is on for is listened to: a fix that turns up for one that was overtaken goes nowhere.
    setRunFixSink((fixes) => {
      if (owner === mine) onFixes(fixes);
    });
    await location.startLocationUpdatesAsync(RUN_LOCATION_TASK, {
      accuracy: location.Accuracy.Highest,
      // Android: at most a fix every two seconds. Filtering is done in run-gps.ts, so no minimum distance.
      timeInterval: 2000,
      distanceInterval: 0,
      // iOS: tuned for running and walking, and never paused by the system mid-run.
      activityType: location.ActivityType.Fitness,
      pausesUpdatesAutomatically: false,
      // iOS: the blue indicator while Valere measures with the app out of sight.
      showsBackgroundLocationIndicator: true,
      deferredUpdatesInterval: 0,
      deferredUpdatesDistance: 0,
      // Android: a foreground service with a notification. This is what makes background permission unnecessary.
      foregroundService: {
        notificationTitle: 'Valere is measuring your run',
        notificationBody: 'Distance and pace are worked out on your phone. Your route is not saved.',
        notificationColor: '#1B2A44',
        // Closing the app ends tracking, the same as on iPhone.
        killServiceOnDestroy: true,
      },
    });
    // Stopped while the phone was starting: what has just come on goes straight off again.
    if (overtaken()) return leave('cancelled');
    return 'ok';
  } catch {
    // Android reports several different causes with the same error, so no guessing which.
    return leave(overtaken() ? 'cancelled' : 'failed');
  }
}

/** Stop measuring. Safe to call when nothing is running, and it beats any start still in progress. */
export async function stopTracking(): Promise<void> {
  latest++;
  owner = null;
  setRunFixSink(null);
  await stopRunLocation();
}

/** The phone's settings page for Valere, where a refused permission can be changed. */
export function openSettings(): void {
  Linking.openSettings().catch(() => {});
}
