// Opens one reported post or comment, and its pictures or video, with the key
// the reporter's phone sent. The formats are set out, and made, in
// src/lib/family-crypto.ts and src/lib/family-cipher.ts in the app.
import type { getStorage } from 'firebase-admin/storage';
import { createDecipheriv } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

type StoredFile = ReturnType<ReturnType<ReturnType<typeof getStorage>['bucket']>['file']>;

const TYPES = { jpg: 'image/jpeg', mp4: 'video/mp4', mov: 'video/quicktime' } as const;
export type OpenedMedia = { type: keyof typeof TYPES; key: Buffer };
export type OpenedItem = { text: string; question: string | null; media: OpenedMedia[] };

/** Null when the key doesn't open it. */
export async function openItem(itemKey: string, body: string, at: { familyId: string; postId: string; commentId: string | null; authorId: string; epoch: number }): Promise<OpenedItem | null> {
  // Loaded when used: this package comes only as an ES module.
  const { xchacha20poly1305 } = await import('@noble/ciphers/chacha.js');
  try {
    const box = Buffer.from(body, 'base64url');
    const where = [at.familyId, at.postId, at.commentId].filter(Boolean).join('/');
    const context = new TextEncoder().encode(`${at.commentId ? 'comment' : 'post'}|${where}|${at.authorId}|${at.epoch}`);
    const plain = xchacha20poly1305(new Uint8Array(Buffer.from(itemKey, 'base64url')), new Uint8Array(box.subarray(0, 24)), context).decrypt(new Uint8Array(box.subarray(24)));
    const x = JSON.parse(Buffer.from(plain).toString('utf8')) as { text?: unknown; question?: unknown; media?: { type?: unknown; key?: unknown }[] };
    const media = (Array.isArray(x.media) ? x.media : []).slice(0, 4).flatMap((m) =>
      typeof m?.type === 'string' && Object.hasOwn(TYPES, m.type) && typeof m.key === 'string' ? [{ type: m.type as keyof typeof TYPES, key: Buffer.from(m.key, 'base64url') }] : [],
    );
    return { text: typeof x.text === 'string' ? x.text : '', question: typeof x.question === 'string' ? x.question : null, media };
  } catch {
    return null;
  }
}

const PIECE = 1024 * 1024;
const NONCE = 12;
const TAG = 16;

/** Takes the pieces apart one at a time, so a long video never sits in memory whole. */
function opener(key: Buffer, context: string): Transform {
  let held = Buffer.alloc(0);
  let n = 0;
  const open = (piece: Buffer, last: boolean) => {
    if (piece.length < NONCE + TAG) throw new Error('Cut short.');
    const d = createDecipheriv('aes-256-gcm', key, piece.subarray(0, NONCE), { authTagLength: TAG });
    d.setAAD(Buffer.from(`file|${context}|${n++}|${last ? 'last' : 'more'}`));
    d.setAuthTag(piece.subarray(piece.length - TAG));
    return Buffer.concat([d.update(piece.subarray(NONCE, piece.length - TAG)), d.final()]);
  };
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      try {
        held = Buffer.concat([held, chunk]);
        // The last piece is marked, so one is held back until more has arrived.
        while (held.length > PIECE + NONCE + TAG) {
          this.push(open(held.subarray(0, PIECE + NONCE + TAG), false));
          held = held.subarray(PIECE + NONCE + TAG);
        }
        done();
      } catch (e) {
        done(e as Error);
      }
    },
    flush(done) {
      try {
        this.push(open(held, true));
        done();
      } catch (e) {
        done(e as Error);
      }
    },
  });
}

export async function openFile(from: StoredFile, to: StoredFile, m: OpenedMedia, context: string): Promise<void> {
  await pipeline(from.createReadStream(), opener(m.key, context), to.createWriteStream({ resumable: false, contentType: TYPES[m.type] }));
}
