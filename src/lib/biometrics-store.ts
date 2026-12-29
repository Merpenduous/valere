import './local-storage';

import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, setDoc, writeBatch } from 'firebase/firestore';

import { type BioData, type BioEntry, parseBioData } from './biometrics';
import { changed } from './changes';
import { firebase } from './firebase';
import type { Store } from './store';

/**
 * Where body and health readings are kept.
 *
 * Signed in: users/{uid}/biometrics/{entryId}, one document per reading.
 * firestore.rules lets only the owner write them (and read them, plus groups
 * the owner turns health sharing on for). Nothing here is sent anywhere
 * else: no analytics, no ads, no Cloud Function reads it.
 *
 * Demo mode (no account): this phone only.
 */
export interface BioStore {
  load(): Promise<BioData>;
  /** Only the latest readings, for Today, which is opened many times a day. */
  loadRecent(): Promise<BioData>;
  save(entry: BioEntry): Promise<void>;
  /** Saves many readings together, like everything from one weigh-in. */
  saveMany(entries: BioEntry[]): Promise<void>;
  remove(entryId: string): Promise<void>;
  /** Deletes several readings together. */
  removeMany(entryIds: string[]): Promise<void>;
  /** Deletes every reading of one metric (used when removing one of your own metrics). */
  removeMetric(metric: string, data: BioData): Promise<void>;
}

// A weigh-in on a smart scale is up to five readings, so this is over five years of daily ones, for the chart to zoom out to.
const MAX_READINGS = 10000;
/** A weigh-in is up to five readings, so this is about a month of daily ones. */
const RECENT_READINGS = 150;
/** A Firestore batch holds 500 writes. */
const BATCH = 400;

export function bioStoreFor(store: Store): BioStore {
  return store.social && firebase ? new FirestoreBioStore(store.userId) : new LocalBioStore(store.userId);
}

class FirestoreBioStore implements BioStore {
  constructor(private uid: string) {}

  private get col() {
    return collection(firebase!.db, 'users', this.uid, 'biometrics');
  }

  load() {
    return this.newest(MAX_READINGS);
  }

  loadRecent() {
    return this.newest(RECENT_READINGS);
  }

  private async newest(count: number): Promise<BioData> {
    const snap = await getDocs(query(this.col, orderBy('at', 'desc'), limit(count)));
    return parseBioData({ v: 1, custom: [], entries: snap.docs.map((d) => ({ ...d.data(), id: d.id })) });
  }

  async save(e: BioEntry) {
    const { id, ...rest } = e;
    await setDoc(doc(this.col, id), rest);
    changed('body');
  }

  async saveMany(entries: BioEntry[]) {
    for (let i = 0; i < entries.length; i += BATCH) {
      const batch = writeBatch(firebase!.db);
      for (const { id, ...rest } of entries.slice(i, i + BATCH)) batch.set(doc(this.col, id), rest);
      await batch.commit();
      changed('body');
    }
  }

  async remove(entryId: string) {
    await deleteDoc(doc(this.col, entryId));
    changed('body');
  }

  async removeMany(entryIds: string[]) {
    for (let i = 0; i < entryIds.length; i += BATCH) {
      const batch = writeBatch(firebase!.db);
      for (const id of entryIds.slice(i, i + BATCH)) batch.delete(doc(this.col, id));
      await batch.commit();
      changed('body');
    }
  }

  async removeMetric(metric: string, data: BioData) {
    await this.removeMany(data.entries.filter((e) => e.metric === metric).map((e) => e.id));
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
    changed('body');
  }

  async load() {
    return this.read();
  }

  async loadRecent() {
    return this.read();
  }

  async save(e: BioEntry) {
    await this.saveMany([e]);
  }

  async saveMany(entries: BioEntry[]) {
    const data = this.read();
    const ids = new Set(entries.map((e) => e.id));
    this.write({ ...data, entries: [...data.entries.filter((x) => !ids.has(x.id)), ...entries] });
  }

  async remove(entryId: string) {
    await this.removeMany([entryId]);
  }

  async removeMany(entryIds: string[]) {
    const data = this.read();
    const ids = new Set(entryIds);
    this.write({ ...data, entries: data.entries.filter((x) => !ids.has(x.id)) });
  }

  async removeMetric(metric: string) {
    const data = this.read();
    this.write({ ...data, entries: data.entries.filter((x) => x.metric !== metric) });
  }
}
