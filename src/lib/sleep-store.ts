import './local-storage';

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';

import { firebase } from './firebase';
import { cleanSleep, type SleepEntry } from './sleep';
import type { Store } from './store';

// ---------- Storage ----------
//
// Signed in: users/{uid}/sleep/{night}, readable only by you (and by family
// only if you turn on health sharing). Demo mode: on this device only.
// The raw screen events never leave the phone; only the confirmed night is saved.

const MAX_NIGHTS = 120;

function localKey(userId: string) {
  return `valere.sleep.${userId}`;
}

function readLocal(userId: string): SleepEntry[] {
  try {
    return JSON.parse(localStorage.getItem(localKey(userId)) ?? '[]') as SleepEntry[];
  } catch {
    return [];
  }
}

function writeLocal(userId: string, entries: SleepEntry[]) {
  localStorage.setItem(localKey(userId), JSON.stringify(entries));
}

export async function listSleep(store: Store, userId = store.userId): Promise<SleepEntry[]> {
  if (!store.social || !firebase) return readLocal(userId).sort((a, b) => (a.night < b.night ? 1 : -1));
  const snap = await getDocs(
    query(collection(firebase.db, 'users', userId, 'sleep'), orderBy('night', 'desc'), limit(MAX_NIGHTS)),
  );
  return snap.docs.map((d) => {
    const { updatedAt: _ignored, ...rest } = d.data();
    return rest as SleepEntry;
  });
}

export async function saveSleep(store: Store, entry: SleepEntry): Promise<void> {
  const clean = cleanSleep(entry);
  if (!store.social || !firebase) {
    writeLocal(store.userId, [...readLocal(store.userId).filter((e) => e.night !== clean.night), clean]);
    return;
  }
  await setDoc(doc(firebase.db, 'users', store.userId, 'sleep', clean.night), { ...clean, updatedAt: serverTimestamp() });
}

export async function deleteSleep(store: Store, night: string): Promise<void> {
  if (!store.social || !firebase) {
    writeLocal(store.userId, readLocal(store.userId).filter((e) => e.night !== night));
    return;
  }
  await deleteDoc(doc(firebase.db, 'users', store.userId, 'sleep', night));
}

// ---------- Family sharing of health data (sleep and body measurements) ----------
//
// users/{uid}/health/settings { shareWithFamily }. Off unless you turn it on.

export async function getHealthSharing(store: Store): Promise<boolean> {
  if (!store.social || !firebase) return false;
  const snap = await getDoc(doc(firebase.db, 'users', store.userId, 'health', 'settings'));
  return snap.exists() && snap.data().shareWithFamily === true;
}

export async function setHealthSharing(store: Store, share: boolean): Promise<void> {
  if (!store.social || !firebase) return;
  await setDoc(
    doc(firebase.db, 'users', store.userId, 'health', 'settings'),
    { shareWithFamily: share, updatedAt: serverTimestamp() },
    { merge: true },
  );
}

/** Deletes every night of sleep, every body measurement and your health settings. */
export async function deleteAllHealthData(store: Store): Promise<void> {
  if (!store.social || !firebase) {
    for (const k of [localKey(store.userId), `valere.biometrics.${store.userId}`]) localStorage.removeItem(k);
    return;
  }
  const db = firebase.db;
  for (const name of ['sleep', 'biometrics', 'health']) {
    // Batches of up to 400, until nothing is left.
    for (;;) {
      const snap = await getDocs(query(collection(db, 'users', store.userId, name), limit(400)));
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 400) break;
    }
  }
}
