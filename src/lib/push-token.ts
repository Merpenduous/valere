// Partner nudges on the phone itself: this phone's push address, kept where
// only its owner and Valere's own server can read it (users/{uid}/private/push)
// and only while they have the alerts on. The server part is
// functions/src/nudge-push.ts.
import './local-storage';

import Constants from 'expo-constants';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Platform } from 'react-native';

import { firebase } from './firebase';
import { getPermission, makeChannels, notifications } from './notifications';
import { loadReminders } from './reminders';

const WAIT_MS = 10_000;
/** Signing out should not hang on a bad connection. */
const SIGN_OUT_WAIT_MS = 4_000;

/** The address this phone last saved, so signing out here never takes away another phone's. */
export function pushTokenKey(userId: string): string {
  return `valere.pushToken.${userId}`;
}
function savedToken(userId: string): string | null {
  try {
    return localStorage.getItem(pushTokenKey(userId));
  } catch {
    return null;
  }
}
function remember(userId: string, token: string | null): void {
  try {
    if (token) localStorage.setItem(pushTokenKey(userId), token);
    else localStorage.removeItem(pushTokenKey(userId));
  } catch {
    // Nothing to do: it is saved again the next time the app opens.
  }
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Took too long.')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const pushDoc = (userId: string) => (firebase ? doc(firebase.db, 'users', userId, 'private', 'push') : null);

/** Gets this phone's address and saves it for the server. Throws when it can't. Permission has to be given already. */
export async function savePushToken(userId: string): Promise<void> {
  const n = notifications();
  const ref = pushDoc(userId);
  if (!n || !ref) throw new Error('Alerts are not available here.');
  await makeChannels(n);
  const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  const { data: token } = await within(WAIT_MS, n.getExpoPushTokenAsync(projectId ? { projectId } : undefined));
  const offsetMin = -new Date().getTimezoneOffset();
  const old = await within(WAIT_MS, getDoc(ref)).catch(() => null);
  // The phone used last is the one that gets the alerts.
  if (old?.data()?.token !== token || old?.data()?.offsetMin !== offsetMin) {
    // `offsetMin` is how far the phone's clock is from UTC, so "one alert a day" means their day.
    await within(WAIT_MS, setDoc(ref, { token, offsetMin, platform: Platform.OS, updatedAt: serverTimestamp() }));
  }
  remember(userId, token);
}

/** Takes this phone's address off the server. Another phone's stays. */
async function deleteToken(userId: string, ms: number): Promise<void> {
  const token = savedToken(userId);
  const ref = pushDoc(userId);
  if (!token || !ref) return;
  await within(
    ms,
    (async () => {
      const snap = await getDoc(ref);
      if (snap.data()?.token === token) await deleteDoc(ref);
    })(),
  );
}

/** Turning the alerts off. Throws when the server could not be told. */
export async function removePushToken(userId: string): Promise<void> {
  await deleteToken(userId, WAIT_MS);
  remember(userId, null);
}

/** The address can change, so it is checked each time the app starts. Never throws. */
export async function refreshPushToken(userId: string): Promise<void> {
  try {
    if (!loadReminders(userId).nudges || (await getPermission()) !== 'granted') return;
    await savePushToken(userId);
  } catch {
    // No signal, most likely. The next start tries again.
  }
}

/** Signing out: this phone stops hearing about this account. Never throws and never waits long. */
export async function forgetPushToken(userId: string): Promise<void> {
  if (!savedToken(userId)) return;
  try {
    await deleteToken(userId, SIGN_OUT_WAIT_MS);
  } catch {
    // The server could not be told, so the phone gives the address up instead.
    await within(SIGN_OUT_WAIT_MS, Promise.resolve(notifications()?.unregisterForNotificationsAsync())).catch(() => undefined);
  }
  remember(userId, null);
}
