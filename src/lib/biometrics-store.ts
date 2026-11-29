import './local-storage';

import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, setDoc, writeBatch } from 'firebase/firestore';

import { type BioData, type BioEntry, parseBioData } from './biometrics';
import { firebase } from './firebase';
import type { Store } from './store';

/**
 * Where body and health readings are kept.
 *
 * Signed in: users/{uid}/biometrics/{entryId}, one document per reading.
 * firestore.rules lets only the owner write them (and read them, plus family
 * only if the owner turns health sharing on). Nothing here is sent anywhere
 * else: no analytics, no ads, no Cloud Function reads it.
 *
 * Demo mode (no account): this phone only.
 */
export interface BioStore {
  load(): Promise<BioData>;
  save(entry: BioEntry): Promise<void>;
  remove(entryId: string): Promise<void>;
  /** Deletes every reading of one metric (used when removing one of your own metrics). */
  removeMetric(metric: string, data: BioData): Promise<void>;
}

const MAX_READINGS = 2000;

export function bioStoreFor(store: Store): BioStore {
  return store.social && firebase ? new FirestoreBioStore(store.userId) : new LocalBioStore(store.userId);
}

class FirestoreBioStore implements BioStore {
  constructor(private uid: string) {}

  private get col() {
    return collection(firebase!.db, 'users', this.uid, 'biometrics');
  }

  async load(): Promise<BioData> {
    const snap = await getDocs(query(this.col, orderBy('at', 'desc'), limit(MAX_READINGS)));
    return parseBioData({ v: 1, custom: [], entries: snap.docs.map((d) => ({ ...d.data(), id: d.id })) });
  }

  async save(e: BioEntry) {
    const { id, ...rest } = e;
    await setDoc(doc(this.col, id), rest);
  }

  async remove(entryId: string) {
    await deleteDoc(doc(this.col, entryId));
  }

  async removeMetric(metric: string, data: BioData) {
    const ids = data.entries.filter((e) => e.metric === metric).map((e) => e.id);
    for (let i = 0; i < ids.length; i += 400) {
      const batch = writeBatch(firebase!.db);
      for (const id of ids.slice(i, i + 400)) batch.delete(doc(this.col, id));
      await batch.commit();
    }
  }
}

class LocalBioStore implements BioStore {
  constructor(private uid: string) {}

  private get key() {
    return `valere.biometrics.${this.uid}`;
  }

  private read(): BioData {
    try {
      const raw = localStorage.getItem(this.key);
      return parseBioData(raw ? JSON.parse(raw) : null);
    } catch {
      return parseBioData(null);
    }
  }

  private write(data: BioData) {
    localStorage.setItem(this.key, JSON.stringify({ v: 1, entries: data.entries }));
  }

  async load() {
    return this.read();
  }

  async save(e: BioEntry) {
    const data = this.read();
    this.write({ ...data, entries: [...data.entries.filter((x) => x.id !== e.id), e] });
  }

  async remove(entryId: string) {
    const data = this.read();
    this.write({ ...data, entries: data.entries.filter((x) => x.id !== entryId) });
  }

  async removeMetric(metric: string) {
    const data = this.read();
    this.write({ ...data, entries: data.entries.filter((x) => x.metric !== metric) });
  }
}
