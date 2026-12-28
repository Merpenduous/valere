import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';

import type { PickedMedia } from './family-media';
import { firebase, mediaBase } from './firebase';

// Family pictures and videos on their way in and out. Files go straight from
// the phone's storage to Cloud Storage and back, so a video is never held in
// memory. storage.rules decides who may.

export function mediaUrl(path: string): string {
  return `${mediaBase}/${encodeURIComponent(path)}?alt=media`;
}

/** The reader's own sign-in, which the rules check against the family's members. */
export async function mediaHeaders(fresh = false): Promise<Record<string, string>> {
  const token = await firebase?.auth.currentUser?.getIdToken(fresh);
  if (!token) throw new Error('Sign in again to see your family.');
  return { Authorization: `Firebase ${token}` };
}

export async function uploadFile(path: string, m: PickedMedia, onProgress: (bytes: number) => void): Promise<void> {
  const url = `${mediaBase}?uploadType=media&name=${encodeURIComponent(path)}`;
  let status = 0;
  try {
    const res = await new File(m.uri).upload(url, {
      httpMethod: 'POST',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { ...(await mediaHeaders()), 'Content-Type': m.contentType },
      mimeType: m.contentType,
      onProgress: (p) => onProgress(p.bytesSent),
    });
    status = res.status;
  } catch {
    throw new Error(sendError(0, m.kind));
  }
  if (status !== 200) throw new Error(sendError(status, m.kind));
}

export function sendError(status: number, kind: PickedMedia['kind']): string {
  const what = kind === 'video' ? 'video' : 'picture';
  if (status === 401 || status === 403) return `Your ${what} couldn’t be added. Your family’s space may be full, or you may have left it.`;
  return `Your ${what} didn’t send. Check your signal and try again. Nothing was posted.`;
}

/** Takes back a file whose post never went out. */
export async function deleteUpload(path: string): Promise<void> {
  await fetch(`${mediaBase}/${encodeURIComponent(path)}`, { method: 'DELETE', headers: await mediaHeaders() });
}

const folder = () => new Directory(Paths.cache, 'family');

/** A copy on this phone, in Valere's own temporary folder. A second look uses the same copy. */
async function localCopy(path: string, onProgress?: (part: number) => void): Promise<File> {
  const dir = folder();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, path.split('/').slice(-2).join('-'));
  if (file.exists) return file;
  // Under another name until it is whole, so a lost signal never leaves half a video behind that looks finished.
  const part = new File(dir, `part-${file.name}`);
  await File.downloadFileAsync(mediaUrl(path), part, {
    headers: await mediaHeaders(),
    idempotent: true,
    onProgress: (p) => (p.totalBytes > 0 ? onProgress?.(p.bytesWritten / p.totalBytes) : undefined),
  });
  part.move(file);
  return file;
}

/** Plays a video full screen in the phone's own player. */
export async function playVideo(path: string, onProgress?: (part: number) => void): Promise<void> {
  const file = await localCopy(path, onProgress);
  const mimeType = path.endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
  if (await File.canPreview(file, { mimeType })) await File.preview(file, { mimeType });
  else await Sharing.shareAsync(file.uri, { mimeType });
}

/** Opens the phone's share sheet for a picture or video: save it to your photos, print it, send it on. */
export async function shareMedia(path: string, onProgress?: (part: number) => void): Promise<void> {
  const file = await localCopy(path, onProgress);
  await Sharing.shareAsync(file.uri, path.endsWith('.jpg') ? { mimeType: 'image/jpeg' } : undefined);
}

/** Removes the family's pictures and videos kept on this phone to save loading them again. */
export function clearFamilyFiles(): void {
  try {
    const dir = folder();
    if (dir.exists) dir.delete();
  } catch {
    // The phone clears this folder by itself in time.
  }
  Image.clearDiskCache().catch(() => undefined);
  Image.clearMemoryCache().catch(() => undefined);
}
