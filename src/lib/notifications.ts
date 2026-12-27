// The one door to expo-notifications. It is native code, so it is missing on
// the web and in builds made before it was added, and everything that uses it
// has to work without it.
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export type Notifications = typeof import('expo-notifications');

let found: Notifications | null | undefined;

/** expo-notifications, or null when this phone's build doesn't have it. */
export function notifications(): Notifications | null {
  if (found !== undefined) return found;
  found = null;
  // Asked first, because a module that throws while it loads is reported as a
  // crash by the app's own loader, and never reaches the catch below.
  if (Platform.OS === 'web' || !requireOptionalNativeModule('ExpoNotificationScheduler')) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    found = require('expo-notifications') as Notifications;
  } catch {
    found = null;
  }
  return found;
}

/** Whether to show anything about reminders and alerts. */
export function notificationsAvailable(): boolean {
  return notifications() !== null;
}

export const REMINDER_CHANNEL = 'reminders';
/** Named in functions/src/nudge-push.ts too: Android shows nothing for a channel that isn't there. */
export const NUDGE_CHANNEL = 'nudges';

/** Android sorts notifications into channels, each with its own switch in the phone's settings. Other phones ignore this. */
export async function makeChannels(n: Notifications): Promise<void> {
  if (Platform.OS !== 'android') return;
  await n.setNotificationChannelAsync(REMINDER_CHANNEL, {
    name: 'Workout reminders',
    description: 'On your training days, at the time you picked.',
    importance: n.AndroidImportance.DEFAULT,
  });
  await n.setNotificationChannelAsync(NUDGE_CHANNEL, {
    name: 'Partner nudges',
    description: 'When someone in one of your groups says it’s time to train.',
    importance: n.AndroidImportance.DEFAULT,
  });
}

export type Permission = 'granted' | 'denied' | 'unasked';

function read(p: Awaited<ReturnType<Notifications['getPermissionsAsync']>>, n: Notifications): Permission {
  if (p.granted || p.ios?.status === n.IosAuthorizationStatus.PROVISIONAL) return 'granted';
  return p.canAskAgain ? 'unasked' : 'denied';
}

/** Whether the phone lets Valere show notifications, without asking. */
export async function getPermission(): Promise<Permission> {
  const n = notifications();
  return n ? read(await n.getPermissionsAsync(), n) : 'denied';
}

/** Asks the phone's own question, when it can still be asked. Only ever called from a tap on a switch that explains why. */
export async function askPermission(): Promise<boolean> {
  const n = notifications();
  if (!n) return false;
  // Android 13 only shows its question once there is a channel.
  await makeChannels(n);
  const before = read(await n.getPermissionsAsync(), n);
  if (before !== 'unasked') return before === 'granted';
  return read(await n.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } }), n) === 'granted';
}
