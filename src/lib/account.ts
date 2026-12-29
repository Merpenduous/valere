import './local-storage';

import { httpsCallable } from 'firebase/functions';

import { clearFamilyFiles } from './family-files';
import { firebase } from './firebase';
import type { Store } from './store';

/**
 * Deletes your account and everything Valere stores about you (workouts, plans,
 * sleep, body measurements, feedback, group links, everything you posted in a
 * family space, your sign-in).
 * In demo mode, clears what this phone keeps. Sign out afterwards.
 */
export async function deleteAccountAndData(store: Store): Promise<void> {
  if (store.social && firebase) {
    await httpsCallable(firebase.functions, 'deleteAccount', { timeout: 540_000 })({});
  }
  // Anything Valere kept on this phone, signed in or not.
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    // Someone else who signs in on this phone would need a new code from their family without theirs.
    if (k?.startsWith('valere.family.keys.') && !k.endsWith(store.userId)) continue;
    if (k?.startsWith('valere.')) keys.push(k);
  }
  keys.forEach((k) => localStorage.removeItem(k));
  clearFamilyFiles();
}
