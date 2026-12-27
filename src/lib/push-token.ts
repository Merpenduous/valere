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

/**
 * The address this phone last saved, so signing out here never takes away
 * another phone's. While a new one is on its way to the server it is the new
 * one and the old one, since either may be what the server has.
 */
export function pushTokenKey(userId: string): string {
  return `valere.pushToken.${userId}`;
}
function savedTokens(userId: string): string[] {
  try {
    return (localStorage.getItem(pushTokenKey(userId)) ?? '').split(' ').filter(Boolean);
  } catch {
    return [];
  }
}
function remember(userId: string, tokens: string[]): void {
  try {
    if (tokens.length) localStorage.setItem(pushTokenKey(userId), [...new Set(tokens)].join(' '));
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

/** A save that is under way, so turning the alerts off or signing out in the middle of one waits for it and then takes it back. */
let saving: Promise<unknown> = Promise.resolve();

/** Gets this phone's address and saves it for the server. Throws when it can't. Permission has to be given already. */
export function savePushToken(userId: string): Promise<void> {
  const job = save(userId);
  saving = Promise.allSettled([saving, job]);
  return job;
}

async function save(userId: string): Promise<void> {
  const n = notifications();
  const ref = pushDoc(userId);
  if (!n || !ref) throw new Error('Alerts are not available here.');
  await makeChannels(n);
  const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  const { data: token } = await within(WAIT_MS, n.getExpoPushTokenAsync(projectId ? { projectId } : undefined));
  // Before it is sent: a save that seems to fail can still arrive later, and has to be found again to be undone.
  remember(userId, [token, ...savedTokens(userId)]);
  const offsetMin = -new Date().getTimezoneOffset();
  const old = await within(WAIT_MS, getDoc(ref)).catch(() => null);
  // The phone used last is the one that gets the alerts.
  if (old?.data()?.token !== token || old?.data()?.offsetMin !== offsetMin) {
    // `offsetMin` is how far the phone's clock is from UTC, so "one alert a day" means their day.
    await within(WAIT_MS, setDoc(ref, { token, offsetMin, platform: Platform.OS, updatedAt: serverTimestamp() }));
  }
  remember(userId, [token]);
}

/** Takes this phone's address off the server. Another phone's stays. */
async function deleteToken(userId: string, ms: number): Promise<void> {
  await within(ms, saving);
  const mine = savedTokens(userId);
  const ref = pushDoc(userId);
  if (!mine.length || !ref) return;
  await within(
    ms,
    (async () => {
      const snap = await getDoc(ref);
      if (mine.includes(snap.data()?.token)) await deleteDoc(ref);
    })(),
  );
}

/** Turning the alerts off. Throws when the server could not be told. */
export async function removePushToken(userId: string): Promise<void> {
  await deleteToken(userId, WAIT_MS);
  remember(userId, []);
}

/** The address can change, so it is checked each time the app starts. One left behind while the alerts are off is taken back. Never throws. */
export async function refreshPushToken(userId: string): Promise<void> {
  try {
    if (!loadReminders(userId).nudges) {
      if (savedTokens(userId).length) await removePushToken(userId);
      return;
    }
    if ((await getPermission()) !== 'granted') return;
    await savePushToken(userId);
  } catch {
    // No signal, most likely. The next start tries again.
  }
}

/** Signing out: this phone stops hearing about this account. Never throws and never waits long. */
export async function forgetPushToken(userId: string): Promise<void> {
  try {
    await deleteToken(userId, SIGN_OUT_WAIT_MS);
  } catch {
    // The server could not be told, so the phone gives the address up instead.
    await within(SIGN_OUT_WAIT_MS, Promise.resolve(notifications()?.unregisterForNotificationsAsync())).catch(() => undefined);
  }
  remember(userId, []);
}
