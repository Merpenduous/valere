import {
  codeKeys,
  fromText,
  type Key,
  lockCard,
  lockCode,
  lockInvite,
  lockPrevious,
  newCode,
  newKey,
  newPhoneKeys,
  openInvite,
  openKey,
  type PhoneCard,
  type PhoneKeys,
  readCard,
  sealKey,
  toText,
  unlockCode,
  unlockPrevious,
} from './family-crypto';
import './local-storage';
import { randomBytes } from './random';

// The keys on this phone: making them, passing them to the rest of the family,
// and changing them when someone goes. How they work: lib/family-crypto.
//
// They are kept in Valere's own storage on the phone, which other apps can't
// read. Deleting the app deletes them. Then a code from someone in the family,
// from another phone of your own, or the spare key brings everything back.
//
// A limit to know about: the server can't open what it passes on, so it can't
// tell a real key from nonsense. Someone in the family with a doctored app
// could hand out nonsense when the key changes, and lock the others out. They
// gain nothing they couldn't read already, but the others would have to start
// a new family space.

export type FamilyState = { id: string; memberIds: string[]; keyEpoch: number; rekey: boolean };
export type PhoneDoc = { uid: string; kind: 'phone' | 'spare'; pub: string; epoch: number; card: string; sealed: string; addedAt: string };

/** What this needs from the server. lib/family-store has the real one. */
export type KeyServer = {
  family(familyId: string): Promise<FamilyState>;
  /** Ids of the families this person is in. */
  mine(): Promise<string[]>;
  phone(familyId: string, id: string): Promise<PhoneDoc | null>;
  phones(familyId: string): Promise<Record<string, PhoneDoc>>;
  /** Each epoch's locked copy of the key before it. */
  chain(familyId: string): Promise<Record<number, string>>;
  call<T>(name: string, data: Record<string, unknown>): Promise<T>;
};

type Held = { epoch: number; keys: Record<number, string>; check: string };
type Ring = { phone?: PhoneKeys & { id: string; name?: string }; families: Record<string, Held> };
export type MyPhone = { id: string; name: string; here: boolean; addedAt: string };

/** Something to tell the person, in words written for them. */
export class FamilyError extends Error {}

/** This phone is in the family but hasn't got its key. */
export class NoKeyError extends FamilyError {
  constructor() {
    super('This phone needs a code from your family before it can do that.');
  }
}

export const isKeyMoved = (e: unknown) => (e as { code?: string })?.code === 'functions/aborted';
const isNoSuchCode = (e: unknown) => (e as { code?: string })?.code === 'functions/not-found';

const TRIES = 4;
/** Stands where a person's id would, for the spare key. functions/src/family.ts has the same. */
const SPARE = 'spare';

/** Changes of key under way, by family, and codes being used. Shared by every screen's FamilyKeys. */
const changing = new Map<string, Promise<unknown>>();
let usingCode = 0;
let codesUsed = 0;
/** Phones known to be on the server's list for a family's current key, so that is asked once. */
const listed = new Set<string>();

export class FamilyKeys {
  private storageKey: string;
  private last: { raw: string; ring: Ring } | null = null;

  constructor(
    private server: KeyServer,
    readonly userId: string,
    private phoneName: string,
    /** Where the keys are kept: this phone, except in tests. */
    private storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
  ) {
    this.storageKey = `valere.family.keys.${userId}`;
  }

  // ---------- What this phone holds ----------

  /** Not to be changed by whoever reads it: see write. */
  private read(): Ring {
    const raw = this.storage.getItem(this.storageKey) ?? '{}';
    if (this.last?.raw !== raw) this.last = { raw, ring: this.parse(raw) };
    return this.last.ring;
  }

  private parse(raw: string): Ring {
    try {
      const r = JSON.parse(raw) as Partial<Ring>;
      return { ...(r.phone ? { phone: r.phone } : {}), families: r.families ?? {} };
    } catch {
      return { families: {} };
    }
  }

  private write(change: (ring: Ring) => void) {
    // Read again just before, so two things at once never undo each other.
    const ring = this.parse(this.storage.getItem(this.storageKey) ?? '{}');
    change(ring);
    this.storage.setItem(this.storageKey, JSON.stringify(ring));
  }

  private keep(familyId: string, epoch: number, key: Key, check: string) {
    this.write((ring) => {
      const old = ring.families[familyId];
      ring.families[familyId] = { epoch: Math.max(epoch, old?.epoch ?? 0), keys: { ...old?.keys, [epoch]: toText(key) }, check };
    });
  }

  key(familyId: string, epoch: number): Key | null {
    const k = this.read().families[familyId]?.keys[epoch];
    return k ? fromText(k) : null;
  }

  private newest(familyId: string): { epoch: number; key: Key; check: string } | null {
    const held = this.read().families[familyId];
    const key = held && this.key(familyId, held.epoch);
    return held && key ? { epoch: held.epoch, key, check: held.check } : null;
  }

  forget(familyId: string) {
    this.write((ring) => delete ring.families[familyId]);
  }

  /**
   * Call before asking the server which families this person is in, then call
   * the answer with them: it drops the keys to the others, and says whether
   * there were any. A family joined in the meantime isn't on that list, and its
   * key is left alone.
   */
  beforeListing(): (familyIds: string[]) => boolean {
    const had = Object.keys(this.read().families);
    const mark = codesUsed;
    return (familyIds) => {
      if (usingCode || codesUsed !== mark) return false;
      const gone = had.filter((id) => !familyIds.includes(id));
      if (gone.length) this.write((ring) => gone.forEach((id) => delete ring.families[id]));
      return gone.length > 0;
    };
  }

  private async thisPhone(): Promise<PhoneKeys & { id: string }> {
    const have = this.read().phone;
    // A new phone filled from the old one's backup arrives with its keys. It becomes a phone of its own, so the old one can still be shut out.
    const usable = (p: Ring['phone']) => p && (p.name ?? this.phoneName) === this.phoneName;
    if (have && usable(have)) return have;
    const made = { id: toText(randomBytes(12)), name: this.phoneName, ...(await newPhoneKeys()) };
    this.write((ring) => {
      if (!usable(ring.phone)) ring.phone = made;
    });
    return this.read().phone!;
  }

  /** This phone, as the server and the family need it, with a family key it already has. */
  private async introduce(familyId: string, epoch: number, key: Key) {
    const phone = await this.thisPhone();
    const check = this.read().families[familyId]?.check ?? toText(randomBytes(16));
    const card: PhoneCard = { userId: this.userId, kind: 'phone', pub: phone.pub, check, name: this.phoneName };
    // Kept before the server is asked: if its answer is lost on the way, the phone is in and has the key.
    this.keep(familyId, epoch, key, check);
    return { id: phone.id, pub: phone.pub, card: lockCard(key, card, familyId, phone.id, epoch) };
  }

  // ---------- Starting, and keeping up ----------

  /** Makes a new family's first key. */
  async start<T>(familyId: string, create: (phone: { id: string; pub: string; card: string }) => Promise<T>): Promise<T> {
    return this.whileUsingCode(async () => create(await this.introduce(familyId, 1, newKey())));
  }

  private async whileUsingCode<T>(what: () => Promise<T>): Promise<T> {
    usingCode++;
    try {
      return await what();
    } finally {
      usingCode--;
      codesUsed++;
    }
  }

  /**
   * Makes sure the server lists this phone, or the next change of key would
   * pass it by. It may not: the signal went just as it joined, or it made way
   * for newer phones. Holding the current key is all it takes to be put back.
   */
  private async stayListed(familyId: string, epoch: number, key: Key) {
    const { id } = await this.thisPhone();
    const mark = `${familyId}/${id}/${epoch}`;
    if (listed.has(mark)) return;
    if (!(await this.server.phone(familyId, id))) {
      await this.server.call('addFamilyPhone', { familyId, epoch, phone: await this.introduce(familyId, epoch, key) });
    }
    listed.add(mark);
  }

  /** Fetches the family's newest key if it changed, and the older ones. False when this phone has no way to: it needs a code. */
  async catchUp(family: FamilyState): Promise<boolean> {
    let held = this.newest(family.id);
    if (!held) return false;
    if (held.epoch < family.keyEpoch) {
      const { id, secret } = await this.thisPhone();
      const doc = await this.server.phone(family.id, id);
      if (!doc?.sealed || doc.epoch <= held.epoch) return false;
      try {
        const key = await openKey(secret, doc.sealed, family.id, id, doc.epoch);
        const card = readCard(key, doc.card, family.id, id, doc.epoch, doc);
        // Only the family knows this phone's check. Without it, the key could be anyone's, the server's included.
        if (card?.check !== held.check) return false;
        this.keep(family.id, doc.epoch, key, held.check);
        held = this.newest(family.id)!;
      } catch {
        return false;
      }
    }
    await this.fetchOlder(family.id, held.epoch);
    // Not worth holding up the family for: it is tried again next time, and before this phone changes the key.
    if (held.epoch === family.keyEpoch) await this.stayListed(family.id, held.epoch, held.key).catch(() => undefined);
    return true;
  }

  private async fetchOlder(familyId: string, epoch: number) {
    const missing = () => Array.from({ length: epoch - 1 }, (_, i) => epoch - 1 - i).find((n) => !this.key(familyId, n));
    if (missing() === undefined) return;
    // Without these, older posts say they can't be opened. That is no reason to hold up the rest.
    const chain = await this.server.chain(familyId).catch(() => null);
    for (let n = missing(); chain && n !== undefined; n = missing()) {
      const next = this.key(familyId, n + 1);
      if (!next || !chain[n + 1]) return;
      try {
        this.keep(familyId, n, unlockPrevious(next, chain[n + 1], familyId, n + 1), this.read().families[familyId].check);
      } catch {
        return;
      }
    }
  }

  /** The key to write with: the newest, changed first if someone has gone since. */
  async ready(family: FamilyState): Promise<{ epoch: number; key: Key }> {
    if (!(await this.catchUp(family))) throw new NoKeyError();
    if (family.rekey) await this.change(family.id);
    const now = this.newest(family.id);
    if (!now) throw new NoKeyError();
    return now;
  }

  /**
   * Gives the family a new key: after someone went, or to shut out phones that
   * are lost (`drop`). Older posts stay readable to everyone who stays. The
   * phones it goes to are ones the family let in, by their cards; one the
   * server made up has none, and gets nothing.
   */
  change(familyId: string, drop: string[] = []): Promise<void> {
    // One at a time on this phone: the feed and a post being sent may both ask.
    const before = changing.get(familyId) ?? Promise.resolve();
    const now = before.catch(() => undefined).then(() => this.doChange(familyId, drop));
    changing.set(familyId, now);
    return now;
  }

  private async doChange(familyId: string, drop: string[]) {
    for (let i = 1; ; i++) {
      const family = await this.server.family(familyId);
      if (!(await this.catchUp(family))) throw new NoKeyError();
      // Someone else's phone got there first.
      if (!family.rekey && !drop.length) return;
      const { epoch, key, check } = this.newest(familyId)!;
      // If the answer to this change is lost, the server's copy is how this phone gets the key it just made.
      await this.stayListed(familyId, epoch, key);
      const docs = await this.server.phones(familyId);
      const next = newKey();
      const to = epoch + 1;
      const phones: Record<string, { card: string; sealed: string }> = {};
      const out = new Set(drop);
      for (const [id, doc] of Object.entries(docs)) {
        if (out.has(id) || (doc.kind === 'phone' && !family.memberIds.includes(doc.uid))) continue;
        const card = doc.epoch === epoch ? readCard(key, doc.card, familyId, id, epoch, doc) : null;
        if (card) phones[id] = { card: lockCard(next, card, familyId, id, to), sealed: await sealKey(card.pub, next, familyId, id, to) };
        else out.add(id);
      }
      try {
        await this.server.call('newFamilyKey', { familyId, epoch: to, previous: lockPrevious(next, key, familyId, to), phones, drop: [...out] });
        this.keep(familyId, to, next, check);
        return;
      } catch (e) {
        if (!isKeyMoved(e) || i >= TRIES) throw e;
      }
    }
  }

  // ---------- Codes ----------

  /** Does something with the family's newest key, again if the key changes meanwhile. */
  private async withNewest<T>(familyId: string, what: (epoch: number, key: Key) => Promise<T>): Promise<T> {
    for (let i = 1; ; i++) {
      const { epoch, key } = await this.ready(await this.server.family(familyId));
      try {
        return await what(epoch, key);
      } catch (e) {
        if (!isKeyMoved(e) || i >= TRIES) throw e;
      }
    }
  }

  /** A new invite, or with `own` a code for another phone of yours that lets nobody else in. */
  async makeInvite(familyId: string, own = false): Promise<{ code: string; expiresAt: string }> {
    const code = newCode();
    const c = await codeKeys(code);
    return this.withNewest(familyId, async (epoch, key) => {
      const { expiresAt } = await this.server.call<{ expiresAt: string }>('newFamilyInvite', {
        familyId,
        epoch,
        invite: c.id,
        sealed: lockInvite(c, familyId, key, epoch),
        ...(own ? { own } : { shown: lockCode(key, code, familyId, epoch) }),
      });
      return { code, expiresAt };
    });
  }

  /** The invite code an organizer made, on any organizer's phone. Null if this phone can't read it. */
  readInvite(familyId: string, shown: string, epoch: number): string | null {
    const key = this.key(familyId, epoch);
    try {
      return key && unlockCode(key, shown, familyId, epoch);
    } catch {
      return null;
    }
  }

  /** A code to write down and keep somewhere safe. It opens the family again if everyone's phones are gone. Replaces the last one. */
  async makeSpare(familyId: string): Promise<string> {
    const code = newCode();
    const c = await codeKeys(code);
    const { pub } = await c.phone();
    // Nobody's in particular: it outlasts whoever made it.
    const card: PhoneCard = { userId: SPARE, kind: 'spare', pub, check: c.check, name: 'Spare key' };
    await this.withNewest(familyId, async (epoch, key) => {
      const phone = { id: c.id, pub, card: lockCard(key, card, familyId, c.id, epoch), sealed: await sealKey(pub, key, familyId, c.id, epoch) };
      try {
        await this.server.call('addFamilyPhone', { familyId, epoch, spare: true, phone });
      } catch (e) {
        if (['aborted', 'permission-denied', 'not-found', 'invalid-argument'].some((x) => (e as { code?: string })?.code === `functions/${x}`)) throw e;
        // It may have worked, and then the one before is dead.
        throw new FamilyError('We couldn’t tell whether that worked. Make another when your signal is back. Until then, don’t count on a spare key you wrote down before.');
      }
    });
    return code;
  }

  /**
   * Uses any kind of code: an invite, one from another phone of your own, or
   * the family's spare key. `join` is what a new member tells the family; left
   * out for someone already in it.
   */
  async useCode(code: string, join: { nickname: string; agreed: boolean } | null): Promise<string> {
    return this.whileUsingCode(() => this.doUseCode(code, join));
  }

  private async doUseCode(code: string, join: { nickname: string; agreed: boolean } | null): Promise<string> {
    const c = await codeKeys(code);
    for (let i = 1; ; i++) {
      try {
        let found: { familyId: string; epoch: number; key: Key; member: boolean };
        try {
          const box = await this.server.call<{ familyId: string; epoch: number; sealed: string; member: boolean }>('openFamilyInvite', { invite: c.id });
          found = { ...box, key: openInvite(c, box.sealed, box.familyId, box.epoch) };
        } catch (e) {
          if (!isNoSuchCode(e)) throw e;
          const spare = await this.findSpare(c);
          if (!spare) throw e;
          found = { ...spare, member: true };
        }
        if (!found.member && !join) throw new FamilyError('That code is for joining a family. Go back and tap Join my family.');
        const phone = await this.introduce(found.familyId, found.epoch, found.key);
        if (found.member) await this.server.call('addFamilyPhone', { familyId: found.familyId, epoch: found.epoch, phone });
        else await this.server.call('joinFamily', { invite: c.id, epoch: found.epoch, phone, ...join });
        return found.familyId;
      } catch (e) {
        if (!isKeyMoved(e) || i >= TRIES) throw e;
      }
    }
  }

  private async findSpare(c: Awaited<ReturnType<typeof codeKeys>>) {
    for (const familyId of await this.server.mine()) {
      const doc = await this.server.phone(familyId, c.id);
      if (doc?.kind !== 'spare') continue;
      const { secret } = await c.phone();
      const key = await openKey(secret, doc.sealed, familyId, c.id, doc.epoch);
      // As with a phone: the check shows the key came from the family.
      if (readCard(key, doc.card, familyId, c.id, doc.epoch, doc)?.check !== c.check) continue;
      return { familyId, epoch: doc.epoch, key };
    }
    return null;
  }

  // ---------- Your phones ----------

  /** This person's phones in a family, and whether the family has a spare key. */
  async phones(familyId: string): Promise<{ mine: MyPhone[]; spare: boolean }> {
    const [docs, here] = await Promise.all([this.server.phones(familyId), this.thisPhone()]);
    const mine = Object.entries(docs)
      .filter(([, d]) => d.uid === this.userId && d.kind === 'phone')
      .map(([id, d]) => {
        const key = this.key(familyId, d.epoch);
        return { id, name: (key && readCard(key, d.card, familyId, id, d.epoch, d)?.name) || 'A phone', here: id === here.id, addedAt: d.addedAt };
      })
      .sort((a, b) => Number(b.here) - Number(a.here) || a.addedAt.localeCompare(b.addedAt));
    return { mine, spare: Object.values(docs).some((d) => d.kind === 'spare') };
  }
}
