import { randomBytes } from './random';

import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { AEAD_ChaCha20Poly1305, KDF_HKDF_SHA256, KEM_DHKEM_X25519_HKDF_SHA256 } from '@panva/hpke-noble';
import { CipherSuite } from 'hpke';

import { CODE_LENGTH } from './family';

// How a family space is encrypted. Only published, reviewed building blocks,
// from packages other people maintain: XChaCha20-Poly1305 to lock things,
// HKDF and scrypt to make one key from another, and HPKE (RFC 9180) to send a
// key to one phone. Nothing here invents a cipher.
//
//   - A family has one key, made on the phone that starts it. Valere's server
//     never has it. It changes whenever someone goes, and each change is an
//     "epoch": 1, 2, 3…
//   - Every post, reply and reaction is locked with a key of its own, worked
//     out from the family key. So a report can hand over one post's key and
//     nothing else.
//   - Every phone has a pair of keys. A new family key is sealed to each phone
//     that stays.
//   - Someone new gets the family key from an invite code: the key is locked
//     with the code, and the server sees neither.
//   - Whatever is locked is tied to its place (family, post, author), so the
//     server can't pass one person's words off as another's.
//
// What this does not do: hide who is in a family, or who posted and when.
// Nor does it stop someone in the family from keeping or passing on what they
// can see, or a server that was taken over from working together with a person
// who has left.

export type Key = Uint8Array;
export const KEY_BYTES = 32;
export const newKey = (): Key => randomBytes(KEY_BYTES);

// ---------- Bytes as text ----------

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding. */
export function toText(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += LETTERS[n >> 18] + LETTERS[(n >> 12) & 63];
    if (i + 1 < b.length) out += LETTERS[(n >> 6) & 63];
    if (i + 2 < b.length) out += LETTERS[n & 63];
  }
  return out;
}

export function fromText(s: string): Uint8Array {
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let n = 0;
  let bits = 0;
  let at = 0;
  for (const c of s) {
    const v = LETTERS.indexOf(c);
    if (v < 0) throw new Error('Not something Valentior locked.');
    n = ((n << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (n >> bits) & 255;
    }
  }
  return out;
}

const utf8 = (s: string) => new TextEncoder().encode(s);
const fromUtf8 = (b: Uint8Array) => new TextDecoder().decode(b);

// ---------- Locking and opening ----------

const NONCE = 24;

/** Locks some bytes. `context` says what and where they are; opening needs the same words. */
export function lock(key: Key, plain: Uint8Array, context: string): string {
  const nonce = randomBytes(NONCE);
  const box = xchacha20poly1305(key, nonce, utf8(context)).encrypt(plain);
  const out = new Uint8Array(NONCE + box.length);
  out.set(nonce);
  out.set(box, NONCE);
  return toText(out);
}

/** Throws when the key is wrong, or anything was changed or moved. */
export function unlock(key: Key, box: string, context: string): Uint8Array {
  const b = fromText(box);
  return xchacha20poly1305(key, b.subarray(0, NONCE), utf8(context)).decrypt(b.subarray(NONCE));
}

/** Spaces after the JSON, so the size of what is stored doesn't tell "yes" from "no". */
const PAD = 128;
const padded = (s: string) => {
  const b = utf8(s);
  const out = new Uint8Array(Math.ceil(b.length / PAD) * PAD).fill(32);
  out.set(b);
  return out;
};

export const lockJson = (key: Key, value: unknown, context: string) => lock(key, padded(JSON.stringify(value)), context);
export const unlockJson = (key: Key, box: string, context: string): unknown => JSON.parse(fromUtf8(unlock(key, box, context)));

// ---------- Posts, replies and reactions ----------

export type Place = { familyId: string; postId: string; commentId?: string; authorId: string; epoch: number };
const where = (p: Place) => [p.familyId, p.postId, p.commentId].filter(Boolean).join('/');
const itemContext = (p: Place) => `${p.commentId ? 'comment' : 'post'}|${where(p)}|${p.authorId}|${p.epoch}`;

/** The key to one post or reply. Knowing it says nothing about the family key, or any other post's. */
export const itemKey = (family: Key, p: Place): Key => hkdf(sha256, family, undefined, utf8(`valere.family.item.1|${itemContext(p)}`), KEY_BYTES);

export const lockItem = (family: Key, value: unknown, p: Place) => lockJson(itemKey(family, p), value, itemContext(p));
export const unlockItem = (family: Key, body: string, p: Place) => unlockJson(itemKey(family, p), body, itemContext(p));

const reactionContext = (familyId: string, postId: string, uid: string, epoch: number) => `reaction|${familyId}/${postId}|${uid}|${epoch}`;
const reactionKey = (family: Key, context: string) => hkdf(sha256, family, undefined, utf8(`valere.family.item.1|${context}`), KEY_BYTES);
/** A reaction is always eight bytes, whichever it is. "3.…": the number is the epoch. */
export function lockReaction(family: Key, reaction: string, familyId: string, postId: string, uid: string, epoch: number): string {
  const context = reactionContext(familyId, postId, uid, epoch);
  return `${epoch}.${lock(reactionKey(family, context), utf8(reaction.padEnd(8)), context)}`;
}
export const reactionEpoch = (box: string) => Number(/^(\d+)\./.exec(box)?.[1] ?? 0);
export function unlockReaction(family: Key, box: string, familyId: string, postId: string, uid: string): string {
  const epoch = reactionEpoch(box);
  const context = reactionContext(familyId, postId, uid, epoch);
  return fromUtf8(unlock(reactionKey(family, context), box.slice(box.indexOf('.') + 1), context)).trim();
}

// ---------- One family key to the next ----------

const chainContext = (familyId: string, epoch: number) => `previous|${familyId}|${epoch}`;
/** The key before, locked with the new one, so whoever has the newest can read everything older. Not the other way round. */
export const lockPrevious = (next: Key, previous: Key, familyId: string, epoch: number) => lock(next, previous, chainContext(familyId, epoch));
export const unlockPrevious = (next: Key, box: string, familyId: string, epoch: number) => unlock(next, box, chainContext(familyId, epoch));

// ---------- Phones ----------

const hpke = new CipherSuite(KEM_DHKEM_X25519_HKDF_SHA256, KDF_HKDF_SHA256, AEAD_ChaCha20Poly1305);

export type PhoneKeys = { pub: string; secret: string };

export async function newPhoneKeys(): Promise<PhoneKeys> {
  return asText(await hpke.GenerateKeyPair(true));
}

async function asText(pair: Awaited<ReturnType<typeof hpke.GenerateKeyPair>>): Promise<PhoneKeys> {
  const [pub, secret] = await Promise.all([hpke.SerializePublicKey(pair.publicKey), hpke.SerializePrivateKey(pair.privateKey)]);
  return { pub: toText(pub), secret: toText(secret) };
}

const sealInfo = (familyId: string, phoneId: string, epoch: number) => utf8(`valere.family.key.1|${familyId}|${phoneId}|${epoch}`);

/** The family key, for one phone alone. */
export async function sealKey(pub: string, key: Key, familyId: string, phoneId: string, epoch: number): Promise<string> {
  const { encapsulatedSecret, ciphertext } = await hpke.Seal(await hpke.DeserializePublicKey(fromText(pub)), key, { info: sealInfo(familyId, phoneId, epoch) });
  return `${toText(encapsulatedSecret)}.${toText(ciphertext)}`;
}

export async function openKey(secret: string, box: string, familyId: string, phoneId: string, epoch: number): Promise<Key> {
  const [enc, ct] = box.split('.');
  const key = await hpke.Open(await hpke.DeserializePrivateKey(fromText(secret)), fromText(enc), fromText(ct ?? ''), { info: sealInfo(familyId, phoneId, epoch) });
  if (key.length !== KEY_BYTES) throw new Error('Not a family key.');
  return key;
}

/**
 * What the family knows about a phone, locked with the family key. The server
 * can't write one, so it can't slip a phone of its own into the list that a new
 * key goes to. `check` is a secret between the phone and the family: a phone
 * handed a new key looks for its own check under it, which shows the key came
 * from someone in the family.
 */
export type PhoneCard = { userId: string; kind: 'phone' | 'spare'; pub: string; check: string; name: string };
const cardContext = (familyId: string, phoneId: string, epoch: number) => `phone|${familyId}|${phoneId}|${epoch}`;
export const lockCard = (family: Key, card: PhoneCard, familyId: string, phoneId: string, epoch: number) => lockJson(family, card, cardContext(familyId, phoneId, epoch));
/** Null when it was not written by the family, or doesn't match what the server says about the phone. */
export function readCard(family: Key, box: string, familyId: string, phoneId: string, epoch: number, claimed: { uid: string; kind: string; pub: string }): PhoneCard | null {
  try {
    const c = unlockJson(family, box, cardContext(familyId, phoneId, epoch)) as PhoneCard;
    return c.userId === claimed.uid && c.kind === claimed.kind && c.pub === claimed.pub ? c : null;
  } catch {
    return null;
  }
}

// ---------- Codes ----------

/** No 0/O or 1/I, so codes are easy to read out over the phone. 32 of them: five bits each. */
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** 16 letters, so 80 bits. The server keeps what a code opens, so the code has to be too long to guess at leisure. */
export const newCode = () => [...randomBytes(CODE_LENGTH)].map((b) => CODE_LETTERS[b % 32]).join('');

export type CodeKeys = {
  /** What the server files it under. Says nothing about the code. */
  id: string;
  /** Locks the family key in an invite. */
  key: Key;
  /** For a spare key, which works like a phone made of paper. */
  phone(): Promise<PhoneKeys>;
  check: string;
};

/** Slow on purpose (about a second), so guessing codes is slower still. */
export async function codeKeys(code: string): Promise<CodeKeys> {
  const root = await scryptAsync(utf8(code), utf8('valere.family.code.1'), { N: 2 ** 12, r: 8, p: 1, dkLen: 32 });
  const part = (what: string, n = 32) => hkdf(sha256, root, undefined, utf8(what), n);
  return {
    id: toText(part('id', 18)),
    key: part('invite'),
    phone: async () => asText(await hpke.DeriveKeyPair(part('spare'), true)),
    check: toText(part('check', 16)),
  };
}

const inviteContext = (id: string, epoch: number) => `invite|${id}|${epoch}`;
export type InviteBox = { familyId: string; key: string };
export const lockInvite = (c: CodeKeys, familyId: string, family: Key, epoch: number) => lockJson(c.key, { familyId, key: toText(family) } satisfies InviteBox, inviteContext(c.id, epoch));
export function openInvite(c: CodeKeys, box: string, familyId: string, epoch: number): Key {
  const x = unlockJson(c.key, box, inviteContext(c.id, epoch)) as InviteBox;
  if (x.familyId !== familyId) throw new Error('That code is for another family.');
  return fromText(x.key);
}

const shownContext = (familyId: string, epoch: number) => `code|${familyId}|${epoch}`;
/** The code itself, for the family's other organizers to send too. */
export const lockCode = (family: Key, code: string, familyId: string, epoch: number) => lockJson(family, code, shownContext(familyId, epoch));
export const unlockCode = (family: Key, box: string, familyId: string, epoch: number) => String(unlockJson(family, box, shownContext(familyId, epoch)));
