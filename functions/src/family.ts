// Family spaces: a private place for relatives who live far apart to post
// messages, pictures and short videos. Kept apart from workout groups: being in
// a family together shares nothing about anyone's training or health.
//
// What people post is encrypted on their phones, with a key this server never
// holds: see src/lib/family-crypto.ts for how. This file moves locked boxes
// around, and decides who may have them.
//
//   families/{id}                    name, who is in it, who runs it, nicknames, bytes of media kept, which key is in use
//   families/{id}/organizer/invite   the current invite code, encrypted for the family (organizers read it)
//   families/{id}/phones/{id}        each phone (and the spare key): its public key, and the family key sealed for it alone
//   families/{id}/keys/{n}           key n-1, encrypted with key n, so older posts can still be read
//   families/{id}/posts/{id}         posts, encrypted, with reactions on them and comments/ under them
//   familyInvites/{id}               the family key, encrypted with an invite code nobody here knows. {id} comes from the code, one way. Server only
//   familyJoins/{uid}                tries at a code today, server only
//   familyReports/{id}               what members reported, readable because the reporter's phone sent the key to that one item, server only, with the files in Storage familyReports/{id}/
//   Storage families/{id}/{uid}/{postId}/  the files of one post
//
// Who is in a family changes only here, so firestore.rules and storage.rules
// can trust its memberIds.
import { FieldPath, FieldValue, getFirestore, Timestamp, type DocumentReference, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions/v2';
import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onObjectDeleted, onObjectFinalized } from 'firebase-functions/v2/storage';

import { openFile, openItem, type OpenedItem } from './family-open.js';

// Read when used: index.ts starts the admin app after its imports have loaded.
const db = () => getFirestore();

export const MAX_FAMILIES = 5;
export const MAX_MEMBERS = 40;
export const INVITE_DAYS = 7;
/** A code for another phone of your own. */
const OWN_INVITE_DAYS = 1;
const MAX_PHONES = 8;
/** Stands where a person's id would, for the spare key: it outlasts whoever made it. */
const SPARE = 'spare';
const JOIN_TRIES_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const REASONS = ['unkind', 'unsafe', 'sexual', 'stranger', 'other'];

type Person = { name: string; joinedAt: string; left?: boolean };
type Family = {
  name: string;
  memberIds: string[];
  /** Everyone who has been in it and may still have something here, so deleting an account finds every family. */
  everMemberIds: string[];
  organizerIds: string[];
  /** Everyone's family nickname. Someone who left but kept their posts there stays, marked `left`, so the posts keep a name. */
  people: Record<string, Person>;
  mediaBytes: number;
  /** Counts up each time the family's key changes. New posts must use the newest. */
  keyEpoch: number;
  /** Someone went, so the key they had must be replaced before anyone posts again. A phone that is still in does it. */
  rekey: boolean;
};

function uidOf(req: CallableRequest): string {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  return req.auth.uid;
}

/** A document id from the app. Never a path. */
function idFrom(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new HttpsError('invalid-argument', `${what} is required.`);
  return value;
}

function shortText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function nickname(value: unknown): string {
  const name = shortText(value, 30);
  if (!name) throw new HttpsError('invalid-argument', 'Tell your family what to call you.');
  return name;
}

/** Everyone agrees to the family rules (and to being 13 or older) before they can post anything. */
function mustAgree(req: CallableRequest) {
  if (req.data?.agreed !== true) throw new HttpsError('failed-precondition', 'Read and agree to the family rules first.');
}

/** Something a phone encrypted or made up, in base64url. Kept and passed on, never understood. */
function sealed(value: unknown, what: string, max = 1000): string {
  if (typeof value !== 'string' || !value || value.length > max || !/^[A-Za-z0-9_.-]+$/.test(value)) throw new HttpsError('invalid-argument', `${what} is required. Update Valentior and try again.`);
  return value;
}

function epochFrom(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1) throw new HttpsError('invalid-argument', 'Update Valentior and try again.');
  return value as number;
}

/** The family's key changed while a phone was working with the old one. The phone fetches the new one and tries again. */
const keyMoved = () => new HttpsError('aborted', 'Your family’s key just changed. Try again.');

type Phone = {
  uid: string;
  kind: 'phone' | 'spare';
  /** Public. The family key is sealed to it, so only that phone can open it. */
  pub: string;
  /** Which key `card` and `sealed` go with. */
  epoch: number;
  /** Encrypted with the family key: proof for the other phones that this one was let in by the family, not by this server. */
  card: string;
  /** The family key, for this phone alone. Empty until the key first changes: a phone that just joined has it already. */
  sealed: string;
  addedAt: string;
};

function phoneFrom(value: unknown, uid: string, epoch: number, kind: Phone['kind']): { id: string; phone: Phone } {
  const p = (value ?? {}) as Record<string, unknown>;
  return {
    id: idFrom(p.id, 'phone'),
    phone: { uid: kind === 'spare' ? SPARE : uid, kind, pub: sealed(p.pub, 'phone', 100), epoch, card: sealed(p.card, 'phone'), sealed: kind === 'spare' ? sealed(p.sealed, 'phone') : '', addedAt: new Date().toISOString() },
  };
}

function familyRef(id: string): DocumentReference {
  return db().collection('families').doc(id);
}

function inviteRef(family: DocumentReference): DocumentReference {
  return family.collection('organizer').doc('invite');
}

function asFamily(snap: DocumentSnapshot): Family | null {
  return snap.exists ? (snap.data() as Family) : null;
}

const invitesOf = (ref: DocumentReference) => db().collection('familyInvites').where('familyId', '==', ref.id);

/** Every invite code to a family stops working at once. Reads first, as transactions need. */
async function closeInvites(tx: Transaction, ref: DocumentReference): Promise<() => void> {
  const open = await tx.get(invitesOf(ref));
  return () => {
    open.docs.forEach((d) => tx.delete(d.ref));
    tx.delete(inviteRef(ref));
  };
}

async function countFamilies(uid: string): Promise<number> {
  const found = await db().collection('families').where('memberIds', 'array-contains', uid).count().get();
  return found.data().count;
}

function rememberAgreement(tx: Transaction, uid: string) {
  tx.set(db().doc(`users/${uid}/private/family`), { rulesAgreedAt: FieldValue.serverTimestamp() }, { merge: true });
}

export const createFamily = onCall(async (req) => {
  const uid = uidOf(req);
  mustAgree(req);
  const me = nickname(req.data?.nickname);
  const name = shortText(req.data?.name, 40) || 'Our family';
  if ((await countFamilies(uid)) >= MAX_FAMILIES) throw new HttpsError('failed-precondition', `You can be in up to ${MAX_FAMILIES} families.`);

  // The phone picks the id, because what it encrypts is tied to it.
  const ref = familyRef(idFrom(req.data?.familyId, 'familyId'));
  const { id, phone } = phoneFrom(req.data?.phone, uid, 1, 'phone');
  await db().runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) throw new HttpsError('already-exists', 'That didn’t work. Try again.');
    tx.set(ref.collection('phones').doc(id), phone);
    tx.set(ref, {
      name,
      memberIds: [uid],
      everMemberIds: [uid],
      organizerIds: [uid],
      people: { [uid]: { name: me, joinedAt: new Date().toISOString() } },
      mediaBytes: 0,
      keyEpoch: 1,
      rekey: false,
      createdAt: FieldValue.serverTimestamp(),
    });
    rememberAgreement(tx, uid);
  });
  return { familyId: ref.id };
});

/** Counts a try at a code against today's allowance, so codes can't be guessed. */
async function takeJoinTry(uid: string): Promise<void> {
  const ref = db().collection('familyJoins').doc(uid);
  const day = new Date().toISOString().slice(0, 10);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = snap.get('day') === day ? ((snap.get('count') as number | undefined) ?? 0) : 0;
    if (count >= JOIN_TRIES_PER_DAY) throw new HttpsError('resource-exhausted', 'That’s a lot of tries for one day. Try again tomorrow.');
    tx.set(ref, { day, count: count + 1 });
  });
}

const badCode = () => new HttpsError('not-found', 'That code doesn’t match a family. It may have run out, so ask for a new one.');

/** An invite that still works for this person. */
function usable(invite: DocumentSnapshot, uid: string): boolean {
  if (!invite.exists || (invite.get('expiresAt') as Timestamp).toMillis() < Date.now()) return false;
  const forUid = invite.get('forUid') as string | null;
  return !forUid || forUid === uid;
}

/** The first half of joining: hands over the box that the code opens. The phone opens it, then joins with proof that it could. */
export const openFamilyInvite = onCall(async (req) => {
  const uid = uidOf(req);
  await takeJoinTry(uid);
  const invite = await db().collection('familyInvites').doc(idFrom(req.data?.invite, 'code')).get();
  if (!usable(invite, uid)) throw badCode();
  const family = asFamily(await familyRef(invite.get('familyId') as string).get());
  if (!family) throw badCode();
  return { familyId: invite.get('familyId') as string, epoch: invite.get('epoch') as number, sealed: invite.get('sealed') as string, member: family.memberIds.includes(uid) };
});

/** Refuses a phone id that is already someone else's, or the spare key's: writing over one would lock its owner out. */
async function mayUse(tx: Transaction, ref: DocumentReference, id: string, phone: Phone) {
  const there = await tx.get(ref.collection('phones').doc(id));
  if (there.exists && (there.get('uid') !== phone.uid || there.get('kind') !== phone.kind)) throw new HttpsError('already-exists', 'That didn’t work. Try again.');
}

/** Adds one of a person's phones. Past the most a person may have, the oldest makes way. If that one is still in use, it puts itself back (lib/family-keys). */
async function addPhone(tx: Transaction, ref: DocumentReference, id: string, phone: Phone): Promise<() => void> {
  await mayUse(tx, ref, id, phone);
  const theirs = await tx.get(ref.collection('phones').where('uid', '==', phone.uid));
  const others = theirs.docs.filter((d) => d.id !== id).sort((a, b) => String(a.get('addedAt')).localeCompare(String(b.get('addedAt'))));
  return () => {
    others.slice(0, Math.max(0, others.length - MAX_PHONES + 1)).forEach((d) => tx.delete(d.ref));
    tx.set(ref.collection('phones').doc(id), phone);
  };
}

export const joinFamily = onCall(async (req) => {
  const uid = uidOf(req);
  mustAgree(req);
  const me = nickname(req.data?.nickname);
  const epoch = epochFrom(req.data?.epoch);
  const { id, phone } = phoneFrom(req.data?.phone, uid, epoch, 'phone');
  const inviteDoc = db().collection('familyInvites').doc(idFrom(req.data?.invite, 'code'));
  const first = await inviteDoc.get();
  if (!usable(first, uid)) throw badCode();
  const ref = familyRef(first.get('familyId') as string);
  if ((await countFamilies(uid)) >= MAX_FAMILIES) throw new HttpsError('failed-precondition', `You can be in up to ${MAX_FAMILIES} families.`);

  await db().runTransaction(async (tx) => {
    const [snap, invite] = await Promise.all([tx.get(ref), tx.get(inviteDoc)]);
    const family = asFamily(snap);
    if (!family || !usable(invite, uid)) throw badCode();
    if (family.rekey || family.keyEpoch !== epoch) throw keyMoved();
    const member = family.memberIds.includes(uid);
    // A code someone made for their own second phone lets nobody new in.
    if (!member && invite.get('forUid')) throw badCode();
    if (!member && family.memberIds.length >= MAX_MEMBERS) throw new HttpsError('failed-precondition', `A family can have up to ${MAX_MEMBERS} people.`);
    const add = await addPhone(tx, ref, id, phone);
    add();
    if (invite.get('forUid')) tx.delete(invite.ref);
    if (!member) tx.update(ref, 'memberIds', FieldValue.arrayUnion(uid), 'everMemberIds', FieldValue.arrayUnion(uid), new FieldPath('people', uid), { name: me, joinedAt: new Date().toISOString() });
    rememberAgreement(tx, uid);
  });
  return { familyId: ref.id };
});

/** Loads the family, checks the caller is in it and has its newest key. */
async function upToDate(tx: Transaction, ref: DocumentReference, uid: string, epoch: number): Promise<Family> {
  const family = asFamily(await tx.get(ref));
  if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');
  if (family.rekey || family.keyEpoch !== epoch) throw keyMoved();
  return family;
}

/**
 * Another phone for someone already in the family (a new one, or Valere put
 * back on an old one), or, from an organizer, the family's spare key: a phone
 * that is only a code on paper.
 */
export const addFamilyPhone = onCall(async (req) => {
  const uid = uidOf(req);
  const epoch = epochFrom(req.data?.epoch);
  const kind = req.data?.spare === true ? 'spare' : 'phone';
  const { id, phone } = phoneFrom(req.data?.phone, uid, epoch, kind);
  const ref = familyRef(idFrom(req.data?.familyId, 'familyId'));
  await db().runTransaction(async (tx) => {
    const family = asFamily(await tx.get(ref));
    if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');
    // Also while the key waits to be changed: a phone that has to do that must be on the list first.
    if (family.keyEpoch !== epoch) throw keyMoved();
    if (kind === 'spare') {
      if (!family.organizerIds.includes(uid)) throw new HttpsError('permission-denied', 'Only a family organizer can do that.');
      // One at a time: a new one replaces the old.
      await mayUse(tx, ref, id, phone);
      const old = await tx.get(ref.collection('phones').where('kind', '==', 'spare'));
      old.docs.forEach((d) => tx.delete(d.ref));
      tx.set(ref.collection('phones').doc(id), phone);
      return;
    }
    (await addPhone(tx, ref, id, phone))();
  });
  return { ok: true };
});

/**
 * Changes the family's key: after someone goes, or when a phone is lost. A
 * member's phone made the new key and sealed it for each phone that stays, so
 * this server passes it on without seeing it. Every invite code stops working,
 * since what it opens is out of date.
 *
 * A phone's card may turn out not to be the family's; whoever finds that drops
 * it. This server can't tell a good card from a bad one, or a real key from
 * nonsense, so it limits when a key may change instead: when someone has gone,
 * when a person shuts out a phone of their own, or when an organizer says so.
 */
export const newFamilyKey = onCall(async (req) => {
  const uid = uidOf(req);
  const epoch = epochFrom(req.data?.epoch);
  const previous = sealed(req.data?.previous, 'previous');
  const given = (req.data?.phones ?? {}) as Record<string, { card?: unknown; sealed?: unknown }>;
  const drop = new Set((Array.isArray(req.data?.drop) ? req.data.drop : []) as unknown[]);
  const ref = familyRef(idFrom(req.data?.familyId, 'familyId'));
  await db().runTransaction(async (tx) => {
    const family = asFamily(await tx.get(ref));
    if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');
    if (family.keyEpoch + 1 !== epoch) throw keyMoved();
    const phones = await tx.get(ref.collection('phones'));
    const close = await closeInvites(tx, ref);
    const ownPhone = phones.docs.some((p) => drop.has(p.id) && p.get('uid') === uid);
    if (!family.rekey && !ownPhone && !family.organizerIds.includes(uid)) throw new HttpsError('permission-denied', 'An organizer needs to do that.');
    for (const p of phones.docs) {
      if (drop.has(p.id) || (p.get('kind') !== 'spare' && !family.memberIds.includes(p.get('uid') as string))) {
        tx.delete(p.ref);
        continue;
      }
      // A phone that was added while the new key was being made: start again with it in.
      if (!Object.hasOwn(given, p.id)) throw keyMoved();
      tx.update(p.ref, { epoch, card: sealed(given[p.id].card, 'phone'), sealed: sealed(given[p.id].sealed, 'phone') });
    }
    close();
    tx.set(ref.collection('keys').doc(String(epoch)), { previous, by: uid, createdAt: FieldValue.serverTimestamp() });
    tx.update(ref, { keyEpoch: epoch, rekey: false });
  });
  return { ok: true };
});

/** Loads the family and checks the caller runs it. */
async function organized(tx: Transaction, ref: DocumentReference, uid: string): Promise<Family> {
  const family = asFamily(await tx.get(ref));
  if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');
  if (!family.organizerIds.includes(uid)) throw new HttpsError('permission-denied', 'Only a family organizer can do that.');
  return family;
}

/**
 * Keeps a new invite. The code itself was made on the phone and stays there:
 * what arrives is an id worked out from it, and the family key encrypted with
 * it. `shown` is the code encrypted for the family, so other organizers can
 * send it too. With `own`, it is for another phone of the caller's, and lets
 * nobody else in.
 */
export const newFamilyInvite = onCall(async (req) => {
  const uid = uidOf(req);
  const own = req.data?.own === true;
  const epoch = epochFrom(req.data?.epoch);
  const box = sealed(req.data?.sealed, 'code');
  const shown = own ? null : sealed(req.data?.shown, 'code');
  const id = idFrom(req.data?.invite, 'code');
  const ref = familyRef(idFrom(req.data?.familyId, 'familyId'));
  const expiresAt = Timestamp.fromMillis(Date.now() + (own ? OWN_INVITE_DAYS : INVITE_DAYS) * DAY_MS);
  await db().runTransaction(async (tx) => {
    const family = await upToDate(tx, ref, uid, epoch);
    if (!own && !family.organizerIds.includes(uid)) throw new HttpsError('permission-denied', 'Only a family organizer can do that.');
    const open = await tx.get(invitesOf(ref));
    // One code for the family and one for each person's own phones. A new one replaces the old.
    open.docs.filter((d) => (d.get('forUid') ?? null) === (own ? uid : null)).forEach((d) => tx.delete(d.ref));
    // Never over another family's.
    tx.create(db().collection('familyInvites').doc(id), { familyId: ref.id, epoch, sealed: box, forUid: own ? uid : null, expiresAt });
    if (!own) tx.set(inviteRef(ref), { shown, epoch, expiresAt });
  });
  return { expiresAt: expiresAt.toDate().toISOString() };
});

/** Changes what the family calls you. */
export const renameInFamily = onCall(async (req) => {
  const uid = uidOf(req);
  const name = nickname(req.data?.nickname);
  const ref = familyRef(idFrom(req.data?.familyId, 'familyId'));
  await db().runTransaction(async (tx) => {
    const family = asFamily(await tx.get(ref));
    if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');
    tx.update(ref, new FieldPath('people', uid, 'name'), name);
  });
  return { ok: true };
});

/** Lets someone else help run the family, or takes that back. */
export const setFamilyOrganizer = onCall(async (req) => {
  const uid = uidOf(req);
  const userId = idFrom(req.data?.userId, 'userId');
  const on = req.data?.on === true;
  const ref = familyRef(idFrom(req.data?.familyId, 'familyId'));
  await db().runTransaction(async (tx) => {
    const family = await organized(tx, ref, uid);
    if (!family.memberIds.includes(userId)) throw new HttpsError('not-found', 'They’re not in this family.');
    if (!on && family.organizerIds.every((o) => o === userId)) throw new HttpsError('failed-precondition', 'A family needs at least one organizer.');
    tx.update(ref, { organizerIds: on ? FieldValue.arrayUnion(userId) : FieldValue.arrayRemove(userId) });
  });
  return { ok: true };
});

type Bucket = ReturnType<ReturnType<typeof getStorage>['bucket']>;
type File = ReturnType<Bucket['file']>;

/** Does something to every file under a folder of the media bucket, a few at a time. A file deleted in the meantime is fine: the clean-up after a post runs beside this. */
async function eachFile(prefix: string, what: (file: File) => Promise<unknown>) {
  const [files] = await getStorage().bucket().getFiles({ prefix });
  for (let i = 0; i < files.length; i += 50) {
    await Promise.all(
      files.slice(i, i + 50).map((f) =>
        what(f).catch((e: { code?: number; message?: string }) => {
          if (e.code !== 404 && !/No such object/.test(e.message ?? '')) throw e;
        }),
      ),
    );
  }
}

const deleteFiles = (prefix: string) => eachFile(prefix, (f) => f.delete());

/**
 * Cloud Storage lets anyone who may open a file ask for a link to it that needs
 * no sign-in. The app never does, but someone could by hand. This makes any
 * such links stop working when a person goes.
 */
const closeLinks = (familyId: string) => eachFile(`families/${familyId}/`, (f) => f.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } }));

/** Everything one person put in one family: posts (with what others wrote under them), comments, reactions and files. */
async function deleteContributions(ref: DocumentReference, uid: string) {
  const posts = await ref.collection('posts').where('authorId', '==', uid).get();
  for (const post of posts.docs) await db().recursiveDelete(post.ref);
  const comments = await db().collectionGroup('comments').where('authorId', '==', uid).get();
  await Promise.all(comments.docs.filter((c) => c.ref.path.startsWith(`${ref.path}/`)).map((c) => c.ref.delete()));
  const field = new FieldPath('reactions', uid);
  // Encrypted, so any text at all.
  const reacted = await ref.collection('posts').where(field, '>', '').get();
  await Promise.all(reacted.docs.map((p) => p.ref.update(field, FieldValue.delete())));
  // Also catches files whose post never got saved.
  await deleteFiles(`families/${ref.id}/${uid}/`);
}

/** Deletes a family nobody is in. Its record goes last, so a clean-up that stops half way is picked up again by tidyFamilies. */
async function deleteFamily(ref: DocumentReference) {
  await deleteFiles(`families/${ref.id}/`);
  for (const posts = ref.collection('posts'); ; ) {
    const some = await posts.limit(100).get();
    if (some.empty) break;
    for (const post of some.docs) await db().recursiveDelete(post.ref);
  }
  await db().recursiveDelete(ref);
}

/**
 * Takes someone out. The door closes first, then their posts go if asked.
 * With nobody left, the family and everything in it is deleted. If the last
 * organizer leaves, whoever has been there longest takes over.
 */
async function takeOut(ref: DocumentReference, uid: string, deletePosts: boolean, by: string | null) {
  const left = await db().runTransaction(async (tx) => {
    const family = by ? await organized(tx, ref, by) : asFamily(await tx.get(ref));
    if (!family || (!family.memberIds.includes(uid) && !(family.everMemberIds ?? []).includes(uid))) return 'nothing';
    const memberIds = family.memberIds.filter((m) => m !== uid);
    // Any code they may know stops working with them, and so do their phones.
    const [phones, close] = await Promise.all([tx.get(ref.collection('phones').where('uid', '==', uid)), closeInvites(tx, ref)]);
    close();
    phones.docs.forEach((d) => tx.delete(d.ref));
    if (memberIds.length === 0) {
      tx.update(ref, { memberIds: [], organizerIds: [] });
      return 'empty';
    }
    let organizerIds = family.organizerIds.filter((o) => o !== uid);
    if (organizerIds.length === 0) {
      organizerIds = [[...memberIds].sort((a, b) => (family.people[a]?.joinedAt ?? '').localeCompare(family.people[b]?.joinedAt ?? ''))[0]];
    }
    // They still know the family's key. Nobody can post until a phone that stays has replaced it (newFamilyKey).
    tx.update(ref, { memberIds, organizerIds, ...(family.memberIds.includes(uid) ? { rekey: true } : {}) });
    // With their posts gone their name goes too, once that has finished (below).
    if (family.people[uid]) tx.update(ref, new FieldPath('people', uid, 'left'), true);
    return 'others';
  });
  if (left === 'nothing') return;
  if (left === 'empty') {
    await deleteFamily(ref);
    return;
  }
  if (deletePosts) {
    await deleteContributions(ref, uid);
    // Unless they came back while this ran.
    await db().runTransaction(async (tx) => {
      const family = asFamily(await tx.get(ref));
      if (family && !family.memberIds.includes(uid)) tx.update(ref, new FieldPath('people', uid), FieldValue.delete(), 'everMemberIds', FieldValue.arrayRemove(uid));
    });
  }
  await closeLinks(ref.id);
}

export const leaveFamily = onCall({ timeoutSeconds: 540 }, async (req) => {
  const uid = uidOf(req);
  await takeOut(familyRef(idFrom(req.data?.familyId, 'familyId')), uid, req.data?.deletePosts === true, null);
  return { ok: true };
});

export const removeFromFamily = onCall({ timeoutSeconds: 540 }, async (req) => {
  const uid = uidOf(req);
  const userId = idFrom(req.data?.userId, 'userId');
  if (userId === uid) throw new HttpsError('invalid-argument', 'To go yourself, leave the family instead.');
  await takeOut(familyRef(idFrom(req.data?.familyId, 'familyId')), userId, req.data?.deletePosts === true, uid);
  return { ok: true };
});

/** Part of deleting an account: every trace of the person, in families they are in and ones they left. */
export async function leaveAllFamilies(uid: string) {
  const families = await db().collection('families').where('everMemberIds', 'array-contains', uid).get();
  for (const f of families.docs) await takeOut(f.ref, uid, true, null);
  await db().collection('familyJoins').doc(uid).delete();
}

/**
 * A member tells the people who run Valere about a post, a comment or a person.
 * Nobody here can read what families post, so the reporter's phone sends the
 * key to the one thing they report (`itemKey`), which opens nothing else. What
 * it opens is what was really posted, not the reporter's word for it. A
 * readable copy is kept, files included, since the post may be deleted before
 * anyone looks, and a warning goes to the log so an alert can watch for it
 * (see SETUP.md).
 */
export const reportInFamily = onCall({ timeoutSeconds: 300, memory: '512MiB' }, async (req) => {
  const uid = uidOf(req);
  const familyId = idFrom(req.data?.familyId, 'familyId');
  const reason = REASONS.includes(req.data?.reason) ? (req.data.reason as string) : 'other';
  const itemKey = req.data?.itemKey ? sealed(req.data.itemKey, 'key', 100) : null;
  const ref = familyRef(familyId);
  const family = asFamily(await ref.get());
  if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');

  const postId = req.data?.postId ? idFrom(req.data.postId, 'postId') : null;
  const commentId = postId && req.data?.commentId ? idFrom(req.data.commentId, 'commentId') : null;
  let about = req.data?.userId ? idFrom(req.data.userId, 'userId') : null;
  let opened: OpenedItem | null = null;
  if (postId) {
    const postRef = ref.collection('posts').doc(postId);
    const snap = await (commentId ? postRef.collection('comments').doc(commentId) : postRef).get();
    if (!snap.exists) throw new HttpsError('not-found', 'That has already been deleted.');
    about = snap.get('authorId') as string;
    opened = itemKey ? await openItem(itemKey, String(snap.get('body') ?? ''), { familyId, postId, commentId, authorId: about, epoch: Number(snap.get('epoch')) }) : null;
  }
  if (!about || !family.people[about]) throw new HttpsError('invalid-argument', 'Say what you are reporting.');

  // The same person reporting the same thing again replaces their first report.
  const id = [familyId, postId ?? 'person', commentId ?? about, uid].join('_');
  const report = db().collection('familyReports').doc(id);
  const files: string[] = [];
  const save = () =>
    report.set({
      familyId,
      postId,
      commentId,
      aboutUserId: about,
      reportedBy: uid,
      reason,
      copy: opened ? { text: opened.text, question: opened.question, files } : null,
      // True when there was something to read but the phone could not open it either.
      unreadable: !!postId && !opened,
      status: 'open',
      createdAt: FieldValue.serverTimestamp(),
    });
  // Kept before its files are, so a report is never lost to a video that won't open.
  await save();
  logger.warn('Family report', { reportId: id, reason });
  const bucket = getStorage().bucket();
  for (const [i, m] of (opened?.media ?? []).entries()) {
    const to = `familyReports/${id}/${i}.${m.type}`;
    try {
      await openFile(bucket.file(`families/${familyId}/${about}/${postId}/${i}.bin`), bucket.file(to), m, `${familyId}/${postId}/${i}`);
      files.push(to);
    } catch (e) {
      logger.error('Could not open a reported file', { reportId: id, error: String(e) });
    }
  }
  if (files.length) await save();
  return { ok: true };
});

/** When a post is deleted, from a phone or here, its comments and files go too. */
export const cleanUpFamilyPost = onDocumentDeleted({ document: 'families/{familyId}/posts/{postId}', retry: true }, async (event) => {
  const { familyId, postId } = event.params;
  const authorId = event.data?.get('authorId') as string | undefined;
  await db().recursiveDelete(familyRef(familyId).collection('posts').doc(postId));
  if (authorId) await deleteFiles(`families/${familyId}/${authorId}/${postId}/`);
});

/** Finishes what a lost signal or a stopped clean-up left behind. Runs once a day; exported apart so it can be tested. */
export async function tidy(now = Date.now()) {
  // Families whose last person left but that were not fully deleted.
  const empty = await db().collection('families').where('memberIds', '==', []).limit(50).get();
  for (const f of empty.docs) await deleteFamily(f.ref);

  // Invite codes that ran out.
  const dead = await db().collection('familyInvites').where('expiresAt', '<', Timestamp.fromMillis(now)).limit(400).get();
  await Promise.all(dead.docs.map((d) => d.ref.delete()));

  // Files sent for a post that never went out, or that outlived it. A day's grace, because the post follows its files.
  const [files] = await getStorage().bucket().getFiles({ prefix: 'families/' });
  const checked = new Map<string, boolean>();
  for (const file of files) {
    const age = now - Date.parse(String(file.metadata.timeCreated));
    // Older ones were checked on earlier days.
    if (!(age > DAY_MS && age < 8 * DAY_MS)) continue;
    const [, familyId, , postId] = file.name.split('/');
    const key = `families/${familyId}/posts/${postId}`;
    if (!checked.has(key)) checked.set(key, (await db().doc(key).get()).exists);
    if (!checked.get(key)) await file.delete({ ignoreNotFound: true });
  }

  // Reports that have been dealt with, a year after they were made.
  const old = await db().collection('familyReports').where('createdAt', '<', Timestamp.fromMillis(now - 365 * DAY_MS)).limit(200).get();
  for (const r of old.docs.filter((d) => d.get('status') === 'closed')) {
    await deleteFiles(`familyReports/${r.id}/`);
    await r.ref.delete();
  }
}

export const tidyFamilies = onSchedule({ schedule: 'every day 09:00', timeZone: 'UTC', timeoutSeconds: 540, memory: '512MiB' }, () => tidy());

/** Keeps families/{id}.mediaBytes, which storage.rules checks before taking another file. */
async function addBytes(name: string | undefined, bytes: number) {
  const [top, familyId] = (name ?? '').split('/');
  if (top !== 'families' || !familyId || !bytes) return;
  await familyRef(familyId)
    .update({ mediaBytes: FieldValue.increment(bytes) })
    .catch((e: { code?: number }) => {
      // 5: the family is gone, so there is nothing to count.
      if (e.code !== 5) throw e;
    });
}

export const countFamilyFile = onObjectFinalized((event) => addBytes(event.data.name, Number(event.data.size)));
export const uncountFamilyFile = onObjectDeleted((event) => addBytes(event.data.name, -Number(event.data.size)));
