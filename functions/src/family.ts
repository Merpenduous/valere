// Family spaces: a private place for relatives who live far apart to post
// messages, pictures and short videos. Kept apart from workout groups: being in
// a family together shares nothing about anyone's training or health.
//
//   families/{id}                    name, who is in it, who runs it, nicknames, bytes of media kept
//   families/{id}/organizer/invite   the current invite code (organizers read it)
//   families/{id}/posts/{id}         posts, with reactions on them and comments/ under them
//   familyInvites/{code}             code -> family, server only
//   familyJoins/{uid}                tries at a code today, server only
//   familyReports/{id}               what members reported, server only
//   Storage families/{id}/{uid}/{postId}/  the files of one post
//
// Who is in a family changes only here, so firestore.rules and storage.rules
// can trust its memberIds.
import { FieldPath, FieldValue, getFirestore, Timestamp, type DocumentReference, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions/v2';
import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { onObjectDeleted, onObjectFinalized } from 'firebase-functions/v2/storage';
import { randomBytes } from 'node:crypto';

// Read when used: index.ts starts the admin app after its imports have loaded.
const db = () => getFirestore();

export const MAX_FAMILIES = 5;
export const MAX_MEMBERS = 40;
export const INVITE_DAYS = 7;
const JOIN_TRIES_PER_DAY = 20;
const REACTIONS = ['love', 'laugh', 'clap', 'hug', 'pray'];
const REASONS = ['unkind', 'unsafe', 'sexual', 'stranger', 'other'];

type Person = { name: string; joinedAt: string; left?: boolean };
type Family = {
  name: string;
  memberIds: string[];
  organizerIds: string[];
  /** Everyone's family nickname. Someone who left but kept their posts there stays, marked `left`, so the posts keep a name. */
  people: Record<string, Person>;
  mediaBytes: number;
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

function newCode(): string {
  // No 0/O or 1/I, so codes are easy to read out over the phone.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(8)].map((b) => alphabet[b % alphabet.length]).join('');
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

/** Swaps the family's code for a new one. The old one stops working at once. Reads first, as transactions need. */
async function rotateInvite(tx: Transaction, ref: DocumentReference): Promise<{ code: string; write(): void }> {
  const old = await tx.get(inviteRef(ref));
  let code = newCode();
  for (let i = 0; i < 5 && (await tx.get(db().collection('familyInvites').doc(code))).exists; i++) code = newCode();
  const expiresAt = Timestamp.fromMillis(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
  return {
    code,
    write() {
      if (old.exists) tx.delete(db().collection('familyInvites').doc(old.get('code') as string));
      tx.set(db().collection('familyInvites').doc(code), { familyId: ref.id, expiresAt });
      tx.set(inviteRef(ref), { code, expiresAt });
    },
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

  const ref = db().collection('families').doc();
  await db().runTransaction(async (tx) => {
    const invite = await rotateInvite(tx, ref);
    invite.write();
    tx.set(ref, {
      name,
      memberIds: [uid],
      organizerIds: [uid],
      people: { [uid]: { name: me, joinedAt: new Date().toISOString() } },
      mediaBytes: 0,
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

export const joinFamily = onCall(async (req) => {
  const uid = uidOf(req);
  mustAgree(req);
  const me = nickname(req.data?.nickname);
  const code = String(req.data?.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 8) throw new HttpsError('invalid-argument', 'A family code has 8 letters and numbers.');
  await takeJoinTry(uid);

  const notFound = () => new HttpsError('not-found', 'That code doesn’t match a family. It may have run out, so ask for a new one.');
  const invite = await db().collection('familyInvites').doc(code).get();
  if (!invite.exists || (invite.get('expiresAt') as Timestamp).toMillis() < Date.now()) throw notFound();
  const ref = familyRef(invite.get('familyId') as string);
  if ((await countFamilies(uid)) >= MAX_FAMILIES) throw new HttpsError('failed-precondition', `You can be in up to ${MAX_FAMILIES} families.`);

  await db().runTransaction(async (tx) => {
    const [snap, still] = await Promise.all([tx.get(ref), tx.get(invite.ref)]);
    const family = asFamily(snap);
    if (!family || !still.exists) throw notFound();
    if (family.memberIds.includes(uid)) return;
    if (family.memberIds.length >= MAX_MEMBERS) throw new HttpsError('failed-precondition', `A family can have up to ${MAX_MEMBERS} people.`);
    tx.update(ref, 'memberIds', FieldValue.arrayUnion(uid), new FieldPath('people', uid), { name: me, joinedAt: new Date().toISOString() });
    rememberAgreement(tx, uid);
  });
  return { familyId: ref.id };
});

/** Loads the family and checks the caller runs it. */
async function organized(tx: Transaction, ref: DocumentReference, uid: string): Promise<Family> {
  const family = asFamily(await tx.get(ref));
  if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');
  if (!family.organizerIds.includes(uid)) throw new HttpsError('permission-denied', 'Only a family organizer can do that.');
  return family;
}

/** A fresh invite code for an organizer to pass on. */
export const newFamilyInvite = onCall(async (req) => {
  const uid = uidOf(req);
  const ref = familyRef(idFrom(req.data?.familyId, 'familyId'));
  await db().runTransaction(async (tx) => {
    await organized(tx, ref, uid);
    (await rotateInvite(tx, ref)).write();
  });
  return { ok: true };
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

/** Deletes files under a folder of the media bucket. Missing files are fine. */
async function deleteFiles(prefix: string) {
  await getStorage().bucket().deleteFiles({ prefix, force: true });
}

/** Everything one person put in one family: posts (with what others wrote under them), comments, reactions and files. */
async function deleteContributions(ref: DocumentReference, uid: string) {
  const posts = await ref.collection('posts').where('authorId', '==', uid).get();
  for (const post of posts.docs) await db().recursiveDelete(post.ref);
  const comments = await db().collectionGroup('comments').where('authorId', '==', uid).get();
  await Promise.all(comments.docs.filter((c) => c.ref.path.startsWith(`${ref.path}/`)).map((c) => c.ref.delete()));
  const field = new FieldPath('reactions', uid);
  const reacted = await ref.collection('posts').where(field, 'in', REACTIONS).get();
  await Promise.all(reacted.docs.map((p) => p.ref.update(field, FieldValue.delete())));
  // Also catches files whose post never got saved.
  await deleteFiles(`families/${ref.id}/${uid}/`);
}

/**
 * Takes someone out. The door closes first, then their posts go if asked.
 * With nobody left, the family and everything in it is deleted. If the last
 * organizer leaves, whoever has been there longest takes over.
 */
async function takeOut(ref: DocumentReference, uid: string, deletePosts: boolean, by: string | null) {
  const gone = await db().runTransaction(async (tx) => {
    const family = by ? await organized(tx, ref, by) : asFamily(await tx.get(ref));
    if (!family || (!family.memberIds.includes(uid) && !family.people[uid])) return false;
    // A code they may know stops working with them. Only when an organizer removed them: leaving is not a security matter.
    const invite = by ? await rotateInvite(tx, ref) : null;
    const memberIds = family.memberIds.filter((m) => m !== uid);
    if (memberIds.length === 0) {
      const old = await tx.get(inviteRef(ref));
      if (old.exists) tx.delete(db().collection('familyInvites').doc(old.get('code') as string));
      tx.delete(ref);
      return true;
    }
    let organizerIds = family.organizerIds.filter((o) => o !== uid);
    if (organizerIds.length === 0) {
      organizerIds = [[...memberIds].sort((a, b) => (family.people[a]?.joinedAt ?? '').localeCompare(family.people[b]?.joinedAt ?? ''))[0]];
    }
    invite?.write();
    tx.update(ref, { memberIds, organizerIds });
    if (deletePosts) tx.update(ref, new FieldPath('people', uid), FieldValue.delete());
    else tx.update(ref, new FieldPath('people', uid, 'left'), true);
    return false;
  });
  if (gone) {
    await db().recursiveDelete(ref);
    await deleteFiles(`families/${ref.id}/`);
  } else if (deletePosts) {
    await deleteContributions(ref, uid);
  }
}

export const leaveFamily = onCall({ timeoutSeconds: 300 }, async (req) => {
  const uid = uidOf(req);
  await takeOut(familyRef(idFrom(req.data?.familyId, 'familyId')), uid, req.data?.deletePosts === true, null);
  return { ok: true };
});

export const removeFromFamily = onCall({ timeoutSeconds: 300 }, async (req) => {
  const uid = uidOf(req);
  const userId = idFrom(req.data?.userId, 'userId');
  if (userId === uid) throw new HttpsError('invalid-argument', 'To go yourself, leave the family instead.');
  await takeOut(familyRef(idFrom(req.data?.familyId, 'familyId')), userId, req.data?.deletePosts === true, uid);
  return { ok: true };
});

/** Part of deleting an account: every trace of the person, in families they are in and ones they left. */
export async function leaveAllFamilies(uid: string) {
  const ids = new Set<string>();
  const add = (path: string) => {
    const [top, id] = path.split('/');
    if (top === 'families') ids.add(id);
  };
  const [current, posts, comments] = await Promise.all([
    db().collection('families').where('memberIds', 'array-contains', uid).get(),
    db().collectionGroup('posts').where('authorId', '==', uid).get(),
    db().collectionGroup('comments').where('authorId', '==', uid).get(),
  ]);
  for (const d of [...current.docs, ...posts.docs, ...comments.docs]) add(d.ref.path);
  for (const id of ids) await takeOut(familyRef(id), uid, true, null);
  await db().collection('familyJoins').doc(uid).delete();
}

/**
 * A member tells the people who run Valere about a post, a comment or a person.
 * Keeps a copy of the words, since the post may be deleted before anyone looks,
 * and writes a warning to the log so an alert can watch for it (see SETUP.md).
 */
export const reportInFamily = onCall(async (req) => {
  const uid = uidOf(req);
  const familyId = idFrom(req.data?.familyId, 'familyId');
  const reason = REASONS.includes(req.data?.reason) ? (req.data.reason as string) : 'other';
  const ref = familyRef(familyId);
  const family = asFamily(await ref.get());
  if (!family?.memberIds.includes(uid)) throw new HttpsError('not-found', 'That family could not be found.');

  const postId = req.data?.postId ? idFrom(req.data.postId, 'postId') : null;
  const commentId = postId && req.data?.commentId ? idFrom(req.data.commentId, 'commentId') : null;
  let about = req.data?.userId ? idFrom(req.data.userId, 'userId') : null;
  let copy: { text: string; media: string[] } | null = null;
  if (postId) {
    const postRef = ref.collection('posts').doc(postId);
    const snap = await (commentId ? postRef.collection('comments').doc(commentId) : postRef).get();
    if (!snap.exists) throw new HttpsError('not-found', 'That has already been deleted.');
    about = snap.get('authorId') as string;
    copy = {
      text: String(snap.get('text') ?? ''),
      media: ((snap.get('media') as { path: string }[] | undefined) ?? []).map((m) => m.path),
    };
  }
  if (!about || !family.people[about]) throw new HttpsError('invalid-argument', 'Say what you are reporting.');

  // The same person reporting the same thing again replaces their first report.
  const id = [familyId, postId ?? 'person', commentId ?? about, uid].join('_');
  await db().collection('familyReports').doc(id).set({
    familyId,
    postId,
    commentId,
    aboutUserId: about,
    reportedBy: uid,
    reason,
    copy,
    status: 'open',
    createdAt: FieldValue.serverTimestamp(),
  });
  logger.warn('Family report', { reportId: id, reason });
  return { ok: true };
});

/** When a post is deleted, from a phone or here, its comments and files go too. */
export const cleanUpFamilyPost = onDocumentDeleted('families/{familyId}/posts/{postId}', async (event) => {
  const { familyId, postId } = event.params;
  const authorId = event.data?.get('authorId') as string | undefined;
  await db().recursiveDelete(familyRef(familyId).collection('posts').doc(postId));
  if (authorId) await deleteFiles(`families/${familyId}/${authorId}/${postId}/`);
});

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
