import * as Device from 'expo-device';
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  type DocumentData,
  FieldPath,
  getCountFromServer,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  type QueryDocumentSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type Transaction,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';

import { lockItem, lockReaction, itemKey, newKey, type Place, reactionEpoch, toText, unlockItem, unlockReaction } from './family-crypto';
import { FamilyError, FamilyKeys, type KeyServer, type MyPhone, type PhoneDoc } from './family-keys';
import {
  type Family,
  type FamilyComment,
  type FamilyHidden,
  type FamilyPost,
  fileContext,
  isReaction,
  LIMITS,
  LOCKED_BODY,
  mediaPath,
  type PostBody,
  type ReactionId,
  readBody,
  type ReportReason,
  toFamily,
} from './family';
import { type Backend, firebase } from './firebase';
import { clearFamilyFiles, uploadFile } from './family-files';
import { keepHidden, keptHidden } from './family-seen';
import type { PickedMedia } from './family-media';
import type { Store } from './store';

/**
 * The family space's storage. Signed in only: a family needs an account.
 *
 *   families/{id}                            name, members, organizers, nicknames, which key is in use
 *   families/{id}/organizer/invite           the invite code, encrypted, for organizers
 *   families/{id}/phones/{id}, keys/{n}      how the family's key gets to each phone (lib/family-keys)
 *   families/{id}/posts/{id}, comments/{id}  what people post, encrypted (lib/family-crypto)
 *   users/{uid}/private/family               whom you blocked and what you hid (yours alone)
 *   Cloud Storage families/{id}/{uid}/{post} pictures and videos, encrypted (lib/family-cipher)
 *
 * Who is in a family changes only through Cloud Functions (functions/src/family.ts).
 *
 * Everything here asks the server. Left to itself the database answers from
 * memory when there is no signal (so a family would look empty), and holds
 * writes back until there is one (so "Posting" would never end). Reads use the
 * "FromServer" calls and writes are transactions, which fail and say so.
 */
export function familyStoreFor(store: Store): FamilyStore | null {
  return store.social && firebase ? new FamilyStore(firebase, store.userId) : null;
}

export const PAGE = 20;
/** Leaving with everything you posted can take a while. */
const LONG_CALL_MS = 540_000;
/** Comments read with each post, for the feed. */
const PREVIEW = 3;
const MAX_COMMENTS = 200;

export type Invite = { code: string; expiresAt: string };
export type PostPage = { posts: FamilyPost[]; more: boolean };

const iso = (v: unknown) => (v instanceof Timestamp ? v.toDate().toISOString() : new Date().toISOString());

/** Words for an error, from the server when it wrote some. */
function friendly(e: unknown): Error {
  if (e instanceof FamilyError) return e;
  const err = e as { code?: string; message?: string };
  const code = err.code?.replace(/^(functions|firestore)\//, '');
  // The server's own sentences are written for people, once the number the package adds ("[404]") is off. A bare code (an old server, a lost signal) is not.
  if (err.code?.startsWith('functions/') && code !== 'internal' && err.message && /[a-z] [a-z]/.test(err.message)) return new Error(err.message.replace(/ \[\d{3}\]$/, ''));
  if (code === 'permission-denied') return new Error('You don’t have access to that. You may have left this family.');
  return new Error('That didn’t work. Check your signal and try again.');
}

const isRefused = (e: unknown) => (e as { code?: string })?.code === 'permission-denied';

export class FamilyStore {
  private keys: FamilyKeys;

  constructor(
    private fb: Backend,
    readonly userId: string,
  ) {
    const phoneDoc = (f: string, id: string) => doc(fb.db, 'families', f, 'phones', id);
    const server: KeyServer = {
      family: async (id) => {
        const snap = await getDocFromServer(doc(fb.db, 'families', id));
        if (!snap.exists()) throw new FamilyError('That family could not be found.');
        return toFamily(id, snap.data());
      },
      mine: async () => (await this.families()).map((f) => f.id),
      phone: async (f, id) => ((await getDocFromServer(phoneDoc(f, id))).data() as PhoneDoc | undefined) ?? null,
      phones: async (f) => Object.fromEntries((await getDocsFromServer(collection(fb.db, 'families', f, 'phones'))).docs.map((d) => [d.id, d.data() as PhoneDoc])),
      chain: async (f) => Object.fromEntries((await getDocsFromServer(collection(fb.db, 'families', f, 'keys'))).docs.map((d) => [Number(d.id), String(d.data().previous)])),
      call: (name, data) => this.rawCall(name, data),
    };
    this.keys = new FamilyKeys(server, userId, Device.modelName ?? 'A phone');
  }

  private async rawCall<T>(name: string, data: Record<string, unknown>, timeout = 70_000): Promise<T> {
    return (await httpsCallable<Record<string, unknown>, T>(this.fb.functions, name, { timeout })(data)).data;
  }

  private async call<T>(name: string, data: Record<string, unknown>, timeout?: number): Promise<T> {
    return this.say(() => this.rawCall<T>(name, data, timeout));
  }

  /** Turns any error into words for the person. */
  private async say<T>(what: () => Promise<T>): Promise<T> {
    try {
      return await what();
    } catch (e) {
      throw friendly(e);
    }
  }

  /** One write that either lands now or fails now. */
  private write(what: (tx: Transaction) => void): Promise<void> {
    return this.say(() => runTransaction(this.fb.db, async (tx) => what(tx), { maxAttempts: 2 }));
  }

  /** The same, for something locked with the family's newest key, which may change while this runs. */
  private writeLocked(familyId: string, what: (tx: Transaction, epoch: number, key: Uint8Array) => void): Promise<void> {
    return this.say(async () => {
      for (let i = 1; ; i++) {
        const family = toFamily(familyId, (await getDocFromServer(doc(this.fb.db, 'families', familyId))).data() ?? {});
        const { epoch, key } = await this.keys.ready(family);
        try {
          await runTransaction(this.fb.db, async (tx) => what(tx, epoch, key), { maxAttempts: 2 });
          return;
        } catch (e) {
          // The server only takes the newest key. If that is why it said no, once more with that one.
          if (!isRefused(e) || i > 1) throw e;
        }
      }
    });
  }

  private get privateDoc() {
    return doc(this.fb.db, 'users', this.userId, 'private', 'family');
  }

  private posts(familyId: string) {
    return collection(this.fb.db, 'families', familyId, 'posts');
  }

  // ---------- Families ----------

  private async families(): Promise<Family[]> {
    const snap = await getDocsFromServer(query(collection(this.fb.db, 'families'), where('memberIds', 'array-contains', this.userId)));
    return snap.docs.map((d) => toFamily(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name));
  }

  list(): Promise<Family[]> {
    return this.say(async () => {
      const keepOnly = this.keys.beforeListing();
      const list = await this.families();
      // Out of a family: its keys and its pictures leave this phone too.
      if (keepOnly(list.map((f) => f.id))) clearFamilyFiles();
      return list;
    });
  }

  /**
   * Gets this phone ready to read a family: fetches its newest key, and if
   * someone has gone since, changes it. False when this phone has no key and
   * needs a code.
   */
  unlock(family: Family): Promise<boolean> {
    return this.say(async () => {
      if (!(await this.keys.catchUp(family))) return false;
      // In the background as far as the reader is concerned. Posting tries again, and says if it can't.
      if (family.rekey) await this.keys.change(family.id).catch(() => undefined);
      return true;
    });
  }

  async get(familyId: string): Promise<Family> {
    const snap = await getDocFromServer(doc(this.fb.db, 'families', familyId)).catch((e) => {
      throw friendly(e);
    });
    if (!snap.exists()) throw new Error('That family could not be found.');
    return toFamily(snap.id, snap.data());
  }

  /** `agreed`: the person ticked the family rules, and that they are 13 or older. */
  create(name: string, nickname: string, agreed: boolean) {
    const familyId = doc(collection(this.fb.db, 'families')).id;
    return this.say(() => this.keys.start(familyId, (phone) => this.rawCall<{ familyId: string }>('createFamily', { familyId, name, nickname, agreed, phone })));
  }
  /** Joins with an invite code. Someone already in the family gets its key on this phone. */
  join(code: string, nickname: string, agreed: boolean) {
    return this.say(() => this.keys.useCode(code, { nickname, agreed }));
  }
  /** Any code that opens a family this person is already in: an invite, one from another phone, or the spare key. */
  useCode(code: string) {
    return this.say(() => this.keys.useCode(code, null));
  }
  async leave(familyId: string, deletePosts: boolean) {
    await this.call('leaveFamily', { familyId, deletePosts }, LONG_CALL_MS);
    this.keys.forget(familyId);
    clearFamilyFiles();
  }
  async remove(familyId: string, userId: string, deletePosts: boolean) {
    await this.call('removeFromFamily', { familyId, userId, deletePosts }, LONG_CALL_MS);
    // They are shut out already. This makes the key they knew useless for anything posted from now on.
    // If it can't be done now, nobody can post until some phone in the family has done it.
    await this.keys.change(familyId).catch(() => undefined);
  }
  async setOrganizer(familyId: string, userId: string, on: boolean) {
    await this.call('setFamilyOrganizer', { familyId, userId, on });
  }
  async setNickname(familyId: string, nickname: string) {
    await this.call('renameInFamily', { familyId, nickname });
  }
  async rename(familyId: string, name: string) {
    await this.write((tx) => tx.update(doc(this.fb.db, 'families', familyId), { name }));
  }

  /** The current invite, for organizers. Makes a new one when there is none, when the old one is running out, or when asked. */
  invite(family: Family, fresh = false): Promise<Invite> {
    return this.say(async () => {
      if (!fresh) {
        const x = (await getDocFromServer(doc(this.fb.db, 'families', family.id, 'organizer', 'invite'))).data();
        const code = x && this.keys.readInvite(family.id, String(x.shown), Number(x.epoch));
        const expiresAt = iso(x?.expiresAt);
        // Not one that dies while it's in the mail.
        if (code && Date.parse(expiresAt) > Date.now() + 24 * 60 * 60 * 1000) return { code, expiresAt };
      }
      return this.keys.makeInvite(family.id);
    });
  }

  // ---------- This person's phones, and the spare key ----------

  phones(familyId: string): Promise<{ mine: MyPhone[]; spare: boolean }> {
    return this.say(() => this.keys.phones(familyId));
  }
  /** A code, good for a day, that opens the family on another phone of yours and lets nobody else in. */
  codeForMyPhone(familyId: string) {
    return this.say(() => this.keys.makeInvite(familyId, true));
  }
  /** Shuts a phone of yours that is lost or gone out of every family it could open, by changing their keys. Returns the names of any it couldn't be done for. */
  dropPhone(phoneId: string): Promise<string[]> {
    return this.say(async () => {
      const left: string[] = [];
      for (const f of await this.families()) {
        const { mine } = await this.keys.phones(f.id);
        if (!mine.some((p) => p.id === phoneId)) continue;
        await this.keys.change(f.id, [phoneId]).catch(() => left.push(f.name));
      }
      return left;
    });
  }
  makeSpare(familyId: string): Promise<string> {
    return this.say(() => this.keys.makeSpare(familyId));
  }

  // ---------- Posts ----------

  /** The newest `count` posts, and whether there are older ones. */
  async listPosts(familyId: string, count = PAGE): Promise<PostPage> {
    try {
      const snap = await getDocsFromServer(query(this.posts(familyId), orderBy('createdAt', 'desc'), limit(count)));
      const posts = await Promise.all(
        snap.docs.map(async (d) => {
          const { comments, count: commentCount } = await this.preview(familyId, d.id);
          return { ...this.toPost(familyId, d), comments, commentCount };
        }),
      );
      return { posts, more: snap.size === count };
    } catch (e) {
      throw friendly(e);
    }
  }

  /** Opens something locked, or null: a key this phone hasn't got, or something that was tampered with. */
  private open<T>(place: Place, what: (key: Uint8Array) => T): T | null {
    const key = this.keys.key(place.familyId, place.epoch);
    try {
      return key && what(key);
    } catch {
      return null;
    }
  }

  private toPost(familyId: string, d: QueryDocumentSnapshot): Omit<FamilyPost, 'comments' | 'commentCount'> {
    // "estimate" gives a post you just sent a time before the server has set it.
    const x = d.data({ serverTimestamps: 'estimate' });
    const place: Place = { familyId, postId: d.id, authorId: String(x.authorId ?? ''), epoch: Number(x.epoch) };
    const body = this.open(place, (key) => readBody(unlockItem(key, String(x.body), place), place));
    const reactions = Object.entries((x.reactions ?? {}) as Record<string, unknown>).flatMap(([uid, box]) => {
      const r = this.open({ ...place, epoch: reactionEpoch(String(box)) }, (key) => unlockReaction(key, String(box), familyId, d.id, uid));
      return isReaction(r) ? [[uid, r] as const] : [];
    });
    return { id: d.id, authorId: place.authorId, epoch: place.epoch, at: iso(x.createdAt), reactions: Object.fromEntries(reactions), ...(body ?? { ...LOCKED_BODY, media: [] }) };
  }

  private toComment(familyId: string, postId: string, d: QueryDocumentSnapshot): FamilyComment {
    const x: DocumentData = d.data({ serverTimestamps: 'estimate' });
    const place: Place = { familyId, postId, commentId: d.id, authorId: String(x.authorId), epoch: Number(x.epoch) };
    const text = this.open(place, (key) => String((unlockItem(key, String(x.body), place) as { text?: unknown }).text ?? '').slice(0, LIMITS.comment));
    return { id: d.id, authorId: place.authorId, epoch: place.epoch, at: iso(x.createdAt), text: text ?? '', ...(text === null ? { locked: true } : {}) };
  }

  /** The latest few comments and how many there are. A post still shows if these can't be read. */
  private async preview(familyId: string, postId: string): Promise<{ comments: FamilyComment[]; count: number }> {
    const col = collection(this.posts(familyId), postId, 'comments');
    const snap = await getDocsFromServer(query(col, orderBy('createdAt', 'desc'), limit(PREVIEW))).catch(() => null);
    const comments = (snap?.docs ?? []).map((d) => this.toComment(familyId, postId, d)).reverse();
    if (comments.length < PREVIEW) return { comments, count: comments.length };
    const all = await getCountFromServer(col).catch(() => null);
    return { comments, count: all?.data().count ?? comments.length };
  }

  /** One post with all its comments, oldest first. */
  async getPost(familyId: string, postId: string): Promise<FamilyPost | null> {
    try {
      const [d, comments] = await Promise.all([
        getDocFromServer(doc(this.posts(familyId), postId)),
        getDocsFromServer(query(collection(this.posts(familyId), postId, 'comments'), orderBy('createdAt', 'desc'), limit(MAX_COMMENTS))),
      ]);
      if (!d.exists()) return null;
      const list = comments.docs.map((c) => this.toComment(familyId, postId, c)).reverse();
      return { ...this.toPost(familyId, d as QueryDocumentSnapshot), comments: list, commentCount: list.length };
    } catch (e) {
      throw friendly(e);
    }
  }

  /** The newest post in each family, for the dot on the Family tab. */
  async latest(families: Family[]): Promise<{ familyId: string; authorId: string; at: string }[]> {
    const found = await Promise.all(
      families.map(async (f) => {
        const snap = await getDocsFromServer(query(this.posts(f.id), orderBy('createdAt', 'desc'), limit(1))).catch(() => null);
        return (snap?.docs ?? []).map((d) => ({ familyId: f.id, authorId: d.data().authorId as string, at: iso(d.data().createdAt) }));
      }),
    );
    return found.flat();
  }

  /**
   * Sends the files, then the post, so nobody sees a post whose pictures are
   * still on their way. Each file is encrypted on this phone first, with a key
   * that goes inside the post. Files whose post never goes out are deleted by the
   * server within a day or two; nobody can see them meanwhile.
   */
  async post(
    familyId: string,
    p: { text: string; question: string | null; media: PickedMedia[] },
    { onProgress, signal }: { onProgress?: (part: number) => void; signal?: AbortSignal } = {},
  ): Promise<void> {
    const ref = doc(this.posts(familyId));
    const total = p.media.reduce((n, m) => n + m.bytes, 0) || 1;
    const media: NonNullable<PostBody['media']> = [];
    let before = 0;
    for (const [i, m] of p.media.entries()) {
      const key = toText(newKey());
      await uploadFile(mediaPath(familyId, this.userId, ref.id, i), m, { key, at: fileContext(familyId, ref.id, i) }, (bytes) => onProgress?.(Math.min(1, (before + bytes) / total)), signal);
      signal?.throwIfAborted?.();
      before += m.bytes;
      media.push({ type: m.ext, key, width: m.width, height: m.height, ...(m.kind === 'video' ? { seconds: m.seconds ?? 0 } : {}) });
    }
    const body: PostBody = { text: p.text.trim(), ...(p.question ? { question: p.question } : {}), ...(media.length ? { media } : {}) };
    await this.writeLocked(familyId, (tx, epoch, key) =>
      tx.set(ref, {
        authorId: this.userId,
        epoch,
        body: lockItem(key, body, { familyId, postId: ref.id, authorId: this.userId, epoch }),
        reactions: {},
        createdAt: serverTimestamp(),
      }),
    );
  }

  /** A Cloud Function then deletes its comments, pictures and videos. */
  async deletePost(familyId: string, postId: string) {
    await this.write((tx) => tx.delete(doc(this.posts(familyId), postId)));
  }

  async react(familyId: string, postId: string, reaction: ReactionId | null) {
    const ref = doc(this.posts(familyId), postId);
    const mine = new FieldPath('reactions', this.userId);
    if (!reaction) await this.write((tx) => tx.update(ref, mine, deleteField()));
    else await this.writeLocked(familyId, (tx, epoch, key) => tx.update(ref, mine, lockReaction(key, reaction, familyId, postId, this.userId, epoch)));
  }

  async comment(familyId: string, postId: string, text: string) {
    const ref = doc(collection(this.posts(familyId), postId, 'comments'));
    await this.writeLocked(familyId, (tx, epoch, key) => {
      const body = lockItem(key, { text: text.trim() }, { familyId, postId, commentId: ref.id, authorId: this.userId, epoch });
      tx.set(ref, { authorId: this.userId, epoch, body, createdAt: serverTimestamp() });
    });
  }

  async deleteComment(familyId: string, postId: string, commentId: string) {
    await this.write((tx) => tx.delete(doc(this.posts(familyId), postId, 'comments', commentId)));
  }

  // ---------- Hiding, blocking and reporting ----------

  /** What you've hidden. If it can't be read, what this phone last knew, so someone you blocked never slips back in. */
  async hidden(): Promise<FamilyHidden> {
    try {
      const x = (await getDocFromServer(this.privateDoc)).data();
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
      const now = { blocked: list(x?.blocked), posts: list(x?.hiddenPosts) };
      keepHidden(this.userId, now);
      return now;
    } catch {
      return keptHidden(this.userId);
    }
  }

  private setPrivate(change: DocumentData) {
    return this.write((tx) => tx.set(this.privateDoc, change, { merge: true }));
  }

  async setBlocked(userId: string, on: boolean) {
    await this.setPrivate({ blocked: on ? arrayUnion(userId) : arrayRemove(userId) });
  }

  /**
   * Tells the people who run Valere. They can't read what families post, so
   * the key to this one post or reply goes along, and opens nothing else. A
   * reported post is also hidden from you.
   */
  async report(familyId: string, about: { post: FamilyPost; comment?: FamilyComment } | { userId: string }, reason: ReportReason) {
    if ('userId' in about) {
      await this.call('reportInFamily', { familyId, userId: about.userId, reason });
      return;
    }
    const { post, comment } = about;
    const it = comment ?? post;
    const place: Place = { familyId, postId: post.id, ...(comment ? { commentId: comment.id } : {}), authorId: it.authorId, epoch: it.epoch };
    const key = this.open(place, (family) => toText(itemKey(family, place)));
    await this.call('reportInFamily', { familyId, postId: post.id, ...(comment ? { commentId: comment.id } : {}), ...(key ? { itemKey: key } : {}), reason }, 310_000);
    if (!comment) await this.setPrivate({ hiddenPosts: arrayUnion(post.id) });
  }
}
