import { Directory, File, FileMode, Paths, UploadType } from 'expo-file-system';
import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';

import type { FamilyMedia } from './family';
import { lockFile, unlockFile } from './family-cipher';
import type { PickedMedia } from './family-media';
import { firebase, mediaBase } from './firebase';

// Family pictures and videos on their way in and out. A file is encrypted on
// this phone before it goes to Cloud Storage and opened on this phone after it
// comes back, a piece at a time, so a video is never held in memory.
// storage.rules decides who may fetch one; the key inside the post opens it.

/** What encrypting a file needs: its own key, and where it belongs. */
export type FileLock = Pick<FamilyMedia, 'key' | 'at'>;

const mediaUrl = (path: string) => `${mediaBase}/${encodeURIComponent(path)}?alt=media`;

/** The person's own sign-in, which the rules check against the family's members. */
async function mediaHeaders(): Promise<Record<string, string>> {
  const token = await firebase?.auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sign in again to see your family.');
  return { Authorization: `Firebase ${token}` };
}

const folder = () => {
  const dir = new Directory(Paths.cache, 'family');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
};

function gone(file: File) {
  try {
    if (file.exists) file.delete();
  } catch {
    // The phone clears this folder by itself in time.
  }
}

/** Reads one file through `work` into another, which is only there at the end if all of it went well. */
async function copyThrough(from: File, to: File, work: (source: { size: number; read(offset: number, length: number): Promise<Uint8Array> }, sink: (b: Uint8Array) => Promise<void>) => Promise<void>) {
  const part = new File(to.parentDirectory, `part-${to.name}`);
  gone(part);
  part.create();
  const input = from.open(FileMode.ReadOnly);
  const output = part.open(FileMode.WriteOnly);
  try {
    await work(
      {
        size: input.size ?? 0,
        read(offset, length) {
          input.offset = offset;
          return input.readBytes(length);
        },
      },
      (b) => output.writeBytes(b),
    );
  } catch (e) {
    output.close();
    gone(part);
    throw e;
  } finally {
    input.close();
    try {
      output.close();
    } catch {
      // Closed already.
    }
  }
  await part.move(to);
}

export async function uploadFile(path: string, m: PickedMedia, lock: FileLock, onProgress: (bytes: number) => void, signal?: AbortSignal): Promise<void> {
  const sealed = new File(folder(), `send-${path.split('/').slice(-2).join('-')}`);
  try {
    gone(sealed);
    await copyThrough(new File(m.uri), sealed, (from, to) => lockFile(from, to, lock.key, lock.at, signal));
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error(`Your ${m.kind === 'video' ? 'video' : 'picture'} couldn’t be made ready to send. Your phone may be out of space.`);
  }
  const url = `${mediaBase}?uploadType=media&name=${encodeURIComponent(path)}`;
  let status = 0;
  try {
    const res = await sealed.upload(url, {
      httpMethod: 'POST',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { ...(await mediaHeaders()), 'Content-Type': 'application/octet-stream' },
      mimeType: 'application/octet-stream',
      onProgress: (p) => onProgress(p.bytesSent),
      signal,
      // The iPhone's other kind waits for a signal to come back, for hours, without saying so.
      sessionType: 'foreground',
    });
    status = res.status;
  } catch {
    throw new Error(sendError(0, m.kind));
  } finally {
    gone(sealed);
  }
  if (status !== 200) throw new Error(sendError(status, m.kind));
}

export function sendError(status: number, kind: PickedMedia['kind']): string {
  const what = kind === 'video' ? 'video' : 'picture';
  if (status === 401 || status === 403) return `Your ${what} couldn’t be added. Your family’s space may be full, or you may have left it.`;
  return `Your ${what} didn’t send. Check your signal and try again. Nothing was posted.`;
}

/** Ones being fetched now, so a picture wanted twice is fetched once. */
const fetching = new Map<string, Promise<File>>();

/** The opened file, in Valere's own temporary folder on this phone. A second look uses the same copy. */
function localCopy(m: FamilyMedia, onProgress?: (part: number) => void): Promise<File> {
  const now = fetching.get(m.path) ?? fetchAndOpen(m, onProgress).finally(() => fetching.delete(m.path));
  fetching.set(m.path, now);
  return now;
}

async function fetchAndOpen(m: FamilyMedia, onProgress?: (part: number) => void): Promise<File> {
  const dir = folder();
  const name = m.path.split('/').slice(-2).join('-').replace(/\.bin$/, '');
  const file = new File(dir, `${name}.${m.type}`);
  if (file.exists) return file;
  const sealed = new File(dir, `${name}.bin`);
  try {
    await turn(async () =>
      File.downloadFileAsync(mediaUrl(m.path), sealed, {
        headers: await mediaHeaders(),
        idempotent: true,
        onProgress: (p) => (p.totalBytes > 0 ? onProgress?.(p.bytesWritten / p.totalBytes) : undefined),
      }),
    );
    await copyThrough(sealed, file, (from, to) => unlockFile(from, to, m.key, m.at));
  } finally {
    gone(sealed);
  }
  return file;
}

/** A few at a time: a feed of twenty posts may want eighty pictures. */
const AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];
async function turn<T>(what: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await what();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** Where on this phone a picture can be shown from. */
export async function openPicture(m: FamilyMedia): Promise<string> {
  return (await localCopy(m)).uri;
}

const mimeType = (m: FamilyMedia) => ({ jpg: 'image/jpeg', mp4: 'video/mp4', mov: 'video/quicktime' })[m.type];

/** Plays a video full screen in the phone's own player. */
export async function playVideo(m: FamilyMedia, onProgress?: (part: number) => void): Promise<void> {
  const file = await localCopy(m, onProgress);
  if (await File.canPreview(file, { mimeType: mimeType(m) })) await File.preview(file, { mimeType: mimeType(m) });
  else await Sharing.shareAsync(file.uri, { mimeType: mimeType(m) });
}

/** Opens the phone's share sheet for a picture or video: save it to your photos, print it, send it on. */
export async function shareMedia(m: FamilyMedia): Promise<void> {
  const file = await localCopy(m);
  await Sharing.shareAsync(file.uri, { mimeType: mimeType(m) });
}

/** Removes the family's pictures and videos kept on this phone to save loading them again. */
export function clearFamilyFiles(): void {
  try {
    const dir = new Directory(Paths.cache, 'family');
    if (dir.exists) dir.delete();
  } catch {
    // The phone clears this folder by itself in time.
  }
  Image.clearDiskCache().catch(() => undefined);
  Image.clearMemoryCache().catch(() => undefined);
}
