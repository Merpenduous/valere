import type { FamilyMedia } from './family';
import { lockFile, unlockFile } from './family-cipher';
import type { PickedMedia } from './family-media';
import { firebase, mediaBase } from './firebase';

// The same as family-files, for the browser version used in development.

export type FileLock = Pick<FamilyMedia, 'key' | 'at'>;

const mediaUrl = (path: string) => `${mediaBase}/${encodeURIComponent(path)}?alt=media`;

async function mediaHeaders(): Promise<Record<string, string>> {
  const token = await firebase?.auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sign in again to see your family.');
  return { Authorization: `Firebase ${token}` };
}

const source = (b: Uint8Array) => ({ size: b.length, read: (offset: number, length: number) => b.subarray(offset, offset + length) });

export async function uploadFile(path: string, m: PickedMedia, lock: FileLock, onProgress: (bytes: number) => void, signal?: AbortSignal): Promise<void> {
  const plain = new Uint8Array(await (await fetch(m.uri)).arrayBuffer());
  const parts: BlobPart[] = [];
  await lockFile(source(plain), (b) => void parts.push(new Uint8Array(b)), lock.key, lock.at, signal);
  const res = await fetch(`${mediaBase}?uploadType=media&name=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: { ...(await mediaHeaders()), 'Content-Type': 'application/octet-stream' },
    body: new Blob(parts),
    signal,
  }).catch(() => {
    throw new Error(sendError(0, m.kind));
  });
  if (!res.ok) throw new Error(sendError(res.status, m.kind));
  onProgress(m.bytes);
}

export function sendError(status: number, kind: PickedMedia['kind']): string {
  return `Your ${kind === 'video' ? 'video' : 'picture'} didn’t send${status ? ` (${status})` : ''}. Check your signal and try again. Nothing was posted.`;
}

export async function openPicture(m: FamilyMedia): Promise<string> {
  const res = await fetch(mediaUrl(m.path), { headers: await mediaHeaders() });
  if (!res.ok) throw new Error('Could not fetch that.');
  const parts: BlobPart[] = [];
  await unlockFile(source(new Uint8Array(await res.arrayBuffer())), (b) => void parts.push(new Uint8Array(b)), m.key, m.at);
  return URL.createObjectURL(new Blob(parts, { type: { jpg: 'image/jpeg', mp4: 'video/mp4', mov: 'video/quicktime' }[m.type] }));
}

async function openInTab(m: FamilyMedia): Promise<void> {
  window.open(await openPicture(m), '_blank');
}

export const playVideo: (m: FamilyMedia, onProgress?: (part: number) => void) => Promise<void> = openInTab;
export const shareMedia = openInTab;
export function clearFamilyFiles(): void {}
