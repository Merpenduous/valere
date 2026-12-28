import './local-storage';

import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';

import { ageFrom } from './coach';
import { firebase } from './firebase';
import type { ScaleBody } from './scale-body';
import type { Store } from './store';

/**
 * What the body numbers need: height, and which of the two formulas to use.
 * Signed in: users/{uid}/private/scale, which only the owner can read. No group
 * sees it, whatever they share. Demo mode: this phone only.
 */
export type ScaleProfile = {
  male: boolean;
  heightCm: number;
  /** Only when it isn't already on About you. */
  birthYear?: number;
};

const localKey = (userId: string) => `valere.scale.${userId}`;

function clean(raw: unknown): ScaleProfile | null {
  const r = raw as Partial<ScaleProfile> | null | undefined;
  if (!r || typeof r.male !== 'boolean' || typeof r.heightCm !== 'number' || !(r.heightCm >= 90 && r.heightCm <= 230)) return null;
  return { male: r.male, heightCm: r.heightCm, ...(typeof r.birthYear === 'number' ? { birthYear: r.birthYear } : {}) };
}

export async function loadScaleProfile(store: Store): Promise<ScaleProfile | null> {
  if (store.social && firebase) return clean((await getDoc(doc(firebase.db, 'users', store.userId, 'private', 'scale'))).data());
  try {
    return clean(JSON.parse(localStorage.getItem(localKey(store.userId)) ?? 'null'));
  } catch {
    return null;
  }
}

export async function saveScaleProfile(store: Store, p: ScaleProfile): Promise<void> {
  if (store.social && firebase) {
    await setDoc(doc(firebase.db, 'users', store.userId, 'private', 'scale'), { ...p, updatedAt: serverTimestamp() });
  } else {
    localStorage.setItem(localKey(store.userId), JSON.stringify(p));
  }
}

export async function deleteScaleProfile(store: Store): Promise<void> {
  if (store.social && firebase) await deleteDoc(doc(firebase.db, 'users', store.userId, 'private', 'scale'));
  localStorage.removeItem(localKey(store.userId));
  localStorage.removeItem(usedKey(store.userId));
  localStorage.removeItem(skippedKey(store.userId));
}

/** The person as the scale needs them. The age on About you wins, since that is the one they keep right. Null when something is missing. */
export function scaleBody(p: ScaleProfile | null, birthYear: number | null | undefined, now = new Date()): ScaleBody | null {
  const age = ageFrom(birthYear ?? p?.birthYear, now);
  return p && age !== null ? { male: p.male, heightCm: p.heightCm, age } : null;
}

// ---------- Kept on this phone ----------

const usedKey = (userId: string) => `valere.scaleUsed.${userId}`;
const skippedKey = (userId: string) => `valere.scaleSkipped.${userId}`;

/** Whether this phone has read the scale before, so permission is settled and it can start looking by itself. */
export function hasUsedScale(userId: string): boolean {
  return localStorage.getItem(usedKey(userId)) === '1';
}

export function rememberScaleUsed(userId: string): void {
  localStorage.setItem(usedKey(userId), '1');
}

/** Older weigh-ins on the scale the person said no to. The scale keeps offering them, Valere doesn't. */
export function skippedWeighIns(userId: string): string[] {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(skippedKey(userId)) ?? '[]');
    return Array.isArray(x) ? x.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

export function skipWeighIns(userId: string, ats: string[]): void {
  localStorage.setItem(skippedKey(userId), JSON.stringify([...new Set([...skippedWeighIns(userId), ...ats])].slice(-200)));
}
