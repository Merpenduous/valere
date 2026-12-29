import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';

import { fromText } from './family-crypto';

// Pictures and videos, encrypted with the phone's own AES-256-GCM (CryptoKit on
// an iPhone, the system's on Android), which is quick enough for a video. Each
// file has a key of its own, kept inside its post. A file is cut into pieces of
// a megabyte so it is never in memory whole; each piece is a 12-byte nonce, the
// encrypted bytes and a 16-byte tag, and is tied to its number and to whether
// it is the last, so pieces can't be dropped, repeated, swapped or cut off.
// functions/src/family-open.ts reads the same format for reports.

export const PIECE = 1024 * 1024;
const EXTRA = 12 + 16;

/** One end of a copy: a file on the phone, or bytes in a browser. */
export type Source = { size: number; read(offset: number, length: number): Uint8Array | Promise<Uint8Array> };
export type Sink = (bytes: Uint8Array) => void | Promise<void>;

/** How big a file is once encrypted. */
export const lockedSize = (bytes: number) => bytes + EXTRA * Math.max(1, Math.ceil(bytes / PIECE));

const context = (at: string, n: number, last: boolean) => new TextEncoder().encode(`file|${at}|${n}|${last ? 'last' : 'more'}`);

/** `at`: fileContext in lib/family. */
export async function lockFile(from: Source, to: Sink, key: string, at: string, signal?: AbortSignal): Promise<void> {
  const k = await AESEncryptionKey.import(fromText(key));
  const pieces = Math.max(1, Math.ceil(from.size / PIECE));
  for (let n = 0; n < pieces; n++) {
    signal?.throwIfAborted?.();
    const plain = await from.read(n * PIECE, Math.min(PIECE, from.size - n * PIECE));
    const box = await aesEncryptAsync(plain, k, { additionalData: context(at, n, n === pieces - 1) });
    await to(await box.combined());
  }
}

/** Throws when the key is wrong or the file was changed or cut short. */
export async function unlockFile(from: Source, to: Sink, key: string, at: string): Promise<void> {
  const k = await AESEncryptionKey.import(fromText(key));
  const step = PIECE + EXTRA;
  const pieces = Math.max(1, Math.ceil(from.size / step));
  for (let n = 0; n < pieces; n++) {
    const box = await from.read(n * step, Math.min(step, from.size - n * step));
    await to(await aesDecryptAsync(AESSealedData.fromCombined(box), k, { additionalData: context(at, n, n === pieces - 1) }));
  }
}
