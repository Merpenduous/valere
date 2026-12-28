import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  type DocumentData,
  FieldPath,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  type QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';

import {
  type Family,
  type FamilyComment,
  type FamilyHidden,
  type FamilyMedia,
  type FamilyPost,
  mediaPath,
  type ReactionId,
  type ReportReason,
  toFamily,
  toPost,
} from './family';
import { type Backend, firebase } from './firebase';
import { clearFamilyFiles, deleteUpload, uploadFile } from './family-files';
import type { PickedMedia } from './family-media';
import type { Store } from './store';

/**
 * The family space's storage. Signed in only: a family needs an account.
 *
 *   families/{id}                            name, members, organizers, nicknames
 *   families/{id}/organizer/invite           the invite code, for organizers
 *   families/{id}/posts/{id}, comments/{id}  what people post
 *   users/{uid}/private/family               whom you blocked and what you hid (yours alone)
 *   Cloud Storage families/{id}/{uid}/{post} pictures and videos
 *
 * Who is in a family changes only through Cloud Functions (functions/src/family.ts).
 */
export function familyStoreFor(store: Store): FamilyStore | null {
  return store.social && firebase ? new FamilyStore(firebase, store.userId) : null;
}

const PAGE = 20;
/** Comments read with each post, for the feed. */
const PREVIEW = 3;
const MAX_COMMENTS = 200;

export type Invite = { code: string; expiresAt: string };
export type PostPage = { posts: FamilyPost[]; more: QueryDocumentSnapshot | null };

const iso = (v: unknown) => (v instanceof Timestamp ? v.toDate().toISOString() : new Date().toISOString());

/** Words for an error, from the server when it wrote some. */
function friendly(e: unknown): Error {
  const err = e as { code?: string; message?: string };
  const code = err.code?.replace(/^(functions|firestore)\//, '');
  // The server's own sentences are written for people. A bare code (an old server, a lost signal) is not.
  if (err.code?.startsWith('functions/') && code !== 'internal' && err.message && /[a-z] [a-z]/.test(err.message)) return new Error(err.message);
  if (code === 'permission-denied') return new Error('You don’t have access to that. You may have left this family.');
  return new Error('That didn’t work. Check your signal and try again.');
}

export class FamilyStore {
  constructor(
    private fb: Backend,
    readonly userId: string,
  ) {}

  private async call<T>(name: string, data: Record<string, unknown>): Promise<T> {
    try {
      return (await httpsCallable<Record<string, unknown>, T>(this.fb.functions, name)(data)).data;
    } catch (e) {
      throw friendly(e);
    }
  }

  private get privateDoc() {
    return doc(this.fb.db, 'users', this.userId, 'private', 'family');
  }

  private posts(familyId: string) {
    return collection(this.fb.db, 'families', familyId, 'posts');
  }

  // ---------- Families ----------

  async list(): Promise<Family[]> {
    try {
      const snap = await getDocs(query(collection(this.fb.db, 'families'), where('memberIds', 'array-contains', this.userId)));
      return snap.docs.map((d) => toFamily(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) {
      throw friendly(e);
    }
  }

  async get(familyId: string): Promise<Family> {
    const snap = await getDoc(doc(this.fb.db, 'families', familyId)).catch((e) => {
      throw friendly(e);
    });
    if (!snap.exists()) throw new Error('That family could not be found.');
    return toFamily(snap.id, snap.data());
  }

  /** `agreed`: the person ticked the family rules, and that they are 13 or older. */
  create(name: string, nickname: string, agreed: boolean) {
    return this.call<{ familyId: string }>('createFamily', { name, nickname, agreed });
  }
  join(code: string, nickname: string, agreed: boolean) {
    return this.call<{ familyId: string }>('joinFamily', { code, nickname, agreed });
  }
  async leave(familyId: string, deletePosts: boolean) {
    await this.call('leaveFamily', { familyId, deletePosts });
    clearFamilyFiles();
  }
  async remove(familyId: string, userId: string, deletePosts: boolean) {
    await this.call('removeFromFamily', { familyId, userId, deletePosts });
  }
  async setOrganizer(familyId: string, userId: string, on: boolean) {
    await this.call('setFamilyOrganizer', { familyId, userId, on });
  }
  async setNickname(familyId: string, nickname: string) {
    await this.call('renameInFamily', { familyId, nickname });
  }
  async rename(familyId: string, name: string) {
    await updateDoc(doc(this.fb.db, 'families', familyId), { name });
  }

  /** The current invite, for organizers. Makes a new one when the old has run out, or when asked. */
  async invite(familyId: string, fresh = false): Promise<Invite> {
    const ref = doc(this.fb.db, 'families', familyId, 'organizer', 'invite');
    const read = async (): Promise<Invite | null> => {
      const x = (await getDoc(ref)).data();
      return x ? { code: x.code as string, expiresAt: iso(x.expiresAt) } : null;
    };
    const now = fresh ? null : await read();
    // Not one that dies while it's in the mail.
    if (now && Date.parse(now.expiresAt) > Date.now() + 24 * 60 * 60 * 1000) return now;
    await this.call('newFamilyInvite', { familyId });
    const made = await read();
    if (!made) throw new Error('Could not make a code. Try again.');
    return made;
  }

  // ---------- Posts ----------

  /** The newest posts, or the page after `after`. */
  async listPosts(familyId: string, after: QueryDocumentSnapshot | null = null): Promise<PostPage> {
    try {
      const snap = await getDocs(query(this.posts(familyId), orderBy('createdAt', 'desc'), ...(after ? [startAfter(after)] : []), limit(PAGE)));
      const posts = await Promise.all(
        snap.docs.map(async (d) => {
          const { comments, count } = await this.preview(familyId, d.id);
          return { ...this.toPost(d), comments, commentCount: count };
        }),
      );
      return { posts, more: snap.size === PAGE ? snap.docs[PAGE - 1] : null };
    } catch (e) {
      throw friendly(e);
    }
  }

  private toPost(d: QueryDocumentSnapshot) {
    // "estimate" gives a post you just sent a time before the server has set it.
    const x = d.data({ serverTimestamps: 'estimate' });
    return toPost(d.id, x, iso(x.createdAt));
  }

  private toComment(d: QueryDocumentSnapshot): FamilyComment {
    const x: DocumentData = d.data({ serverTimestamps: 'estimate' });
    return { id: d.id, authorId: String(x.authorId), text: String(x.text ?? ''), at: iso(x.createdAt) };
  }

  /** The latest few comments and how many there are. A post still shows if these can't be read. */
  private async preview(familyId: string, postId: string): Promise<{ comments: FamilyComment[]; count: number }> {
    const col = collection(this.posts(familyId), postId, 'comments');
    const snap = await getDocs(query(col, orderBy('createdAt', 'desc'), limit(PREVIEW))).catch(() => null);
    const comments = (snap?.docs ?? []).map((d) => this.toComment(d)).reverse();
    if (comments.length < PREVIEW) return { comments, count: comments.length };
    const all = await getCountFromServer(col).catch(() => null);
    return { comments, count: all?.data().count ?? comments.length };
  }

  /** One post with all its comments, oldest first. */
  async getPost(familyId: string, postId: string): Promise<FamilyPost | null> {
    try {
      const [d, comments] = await Promise.all([
        getDoc(doc(this.posts(familyId), postId)),
        getDocs(query(collection(this.posts(familyId), postId, 'comments'), orderBy('createdAt', 'desc'), limit(MAX_COMMENTS))),
      ]);
      if (!d.exists()) return null;
      const list = comments.docs.map((c) => this.toComment(c)).reverse();
      return { ...this.toPost(d), comments: list, commentCount: list.length };
    } catch (e) {
      throw friendly(e);
    }
  }

  /** The newest post in each family, for the dot on the Family tab. */
  async latest(families: Family[]): Promise<{ familyId: string; authorId: string; at: string }[]> {
    const found = await Promise.all(
      families.map(async (f) => {
        const snap = await getDocs(query(this.posts(f.id), orderBy('createdAt', 'desc'), limit(1))).catch(() => null);
        return (snap?.docs ?? []).map((d) => ({ familyId: f.id, authorId: d.data().authorId as string, at: iso(d.data().createdAt) }));
      }),
    );
    return found.flat();
  }

  /**
   * Sends the files, then the post, so nobody sees a post whose pictures are
   * still on their way. If anything fails, what was sent is taken back.
   */
  async post(
    familyId: string,
    p: { text: string; question: string | null; media: PickedMedia[] },
    onProgress?: (done: number) => void,
  ): Promise<void> {
    const ref = doc(this.posts(familyId));
    const total = p.media.reduce((n, m) => n + m.bytes, 0) || 1;
    const sent: string[] = [];
    let before = 0;
    try {
      const media: FamilyMedia[] = [];
      for (const [i, m] of p.media.entries()) {
        const path = mediaPath(familyId, this.userId, ref.id, i, m.ext);
        sent.push(path);
        await uploadFile(path, m, (bytes) => onProgress?.(Math.min(1, (before + bytes) / total)));
        before += m.bytes;
        media.push({ kind: m.kind, path, width: m.width, height: m.height, ...(m.kind === 'video' ? { seconds: m.seconds ?? 0 } : {}) });
      }
      await setDoc(ref, {
        authorId: this.userId,
        text: p.text.trim(),
        ...(p.question ? { question: p.question } : {}),
        media,
        reactions: {},
        createdAt: serverTimestamp(),
      });
    } catch (e) {
      await Promise.all(sent.map((path) => deleteUpload(path).catch(() => undefined)));
      // uploadFile's own errors already say what to do.
      throw (e as { code?: string }).code ? friendly(e) : e;
    }
  }

  /** A Cloud Function then deletes its comments, pictures and videos. */
  async deletePost(familyId: string, postId: string) {
    await deleteDoc(doc(this.posts(familyId), postId)).catch((e) => {
      throw friendly(e);
    });
  }

  async react(familyId: string, postId: string, reaction: ReactionId | null) {
    await updateDoc(doc(this.posts(familyId), postId), new FieldPath('reactions', this.userId), reaction ?? deleteField());
  }

  async comment(familyId: string, postId: string, text: string) {
    await addDoc(collection(this.posts(familyId), postId, 'comments'), {
      authorId: this.userId,
      text: text.trim(),
      createdAt: serverTimestamp(),
    }).catch((e) => {
      throw friendly(e);
    });
  }

  async deleteComment(familyId: string, postId: string, commentId: string) {
    await deleteDoc(doc(this.posts(familyId), postId, 'comments', commentId)).catch((e) => {
      throw friendly(e);
    });
  }

  // ---------- Hiding, blocking and reporting ----------

  async hidden(): Promise<FamilyHidden> {
    const x = (await getDoc(this.privateDoc)).data();
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
    return { blocked: list(x?.blocked), posts: list(x?.hiddenPosts) };
  }

  async setBlocked(userId: string, on: boolean) {
    await setDoc(this.privateDoc, { blocked: on ? arrayUnion(userId) : arrayRemove(userId) }, { merge: true });
  }

  /** Tells the people who run Valere. A reported post is also hidden from you. */
  async report(familyId: string, about: { postId?: string; commentId?: string; userId?: string }, reason: ReportReason) {
    await this.call('reportInFamily', { familyId, ...about, reason });
    if (about.postId && !about.commentId) await setDoc(this.privateDoc, { hiddenPosts: arrayUnion(about.postId) }, { merge: true });
  }
}
