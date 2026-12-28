import type { PickedMedia } from './family-media';
import { firebase, mediaBase } from './firebase';

// The same as family-files, for the browser version used in development.

export function mediaUrl(path: string): string {
  return `${mediaBase}/${encodeURIComponent(path)}?alt=media`;
}

export async function mediaHeaders(fresh = false): Promise<Record<string, string>> {
  const token = await firebase?.auth.currentUser?.getIdToken(fresh);
  if (!token) throw new Error('Sign in again to see your family.');
  return { Authorization: `Firebase ${token}` };
}

export async function uploadFile(path: string, m: PickedMedia, onProgress: (bytes: number) => void): Promise<void> {
  const body = await (await fetch(m.uri)).blob();
  const res = await fetch(`${mediaBase}?uploadType=media&name=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: { ...(await mediaHeaders()), 'Content-Type': m.contentType },
    body,
  });
  if (!res.ok) throw new Error(sendError(res.status, m.kind));
  onProgress(m.bytes);
}

export function sendError(status: number, kind: PickedMedia['kind']): string {
  return `Your ${kind === 'video' ? 'video' : 'picture'} didn’t send (${status}). Nothing was posted.`;
}

export async function deleteUpload(path: string): Promise<void> {
  await fetch(`${mediaBase}/${encodeURIComponent(path)}`, { method: 'DELETE', headers: await mediaHeaders() });
}

async function openInTab(path: string): Promise<void> {
  const blob = await (await fetch(mediaUrl(path), { headers: await mediaHeaders() })).blob();
  window.open(URL.createObjectURL(blob), '_blank');
}

export const playVideo = openInTab;
export const shareMedia = openInTab;
export function clearFamilyFiles(): void {}
