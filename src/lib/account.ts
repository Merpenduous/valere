import './local-storage';

import { httpsCallable } from 'firebase/functions';

import { firebase } from './firebase';
import { stopReminders } from './reminder-sync';
import type { Store } from './store';

/**
 * Deletes your account and everything Valere stores about you (workouts, plans,
 * sleep, body measurements, feedback, group links, your sign-in).
 * In demo mode, clears what this phone keeps. Sign out afterwards.
 */
export async function deleteAccountAndData(store: Store): Promise<void> {
  if (store.social && firebase) {
    await httpsCallable(firebase.functions, 'deleteAccount')({});
  }
  // First, so nothing sets a reminder again while the rest is cleared away.
  await stopReminders(store.userId);
  // Anything Valere kept on this phone, signed in or not.
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith('valere.')) keys.push(k);
  }
  keys.forEach((k) => localStorage.removeItem(k));
}
