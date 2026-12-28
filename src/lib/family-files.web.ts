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

export async function uploadFile(path: string, m: PickedMedia, onProgress: (bytes: number) => void, signal?: AbortSignal): Promise<void> {
  const body = await (await fetch(m.uri)).blob();
  const res = await fetch(`${mediaBase}?uploadType=media&name=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: { ...(await mediaHeaders()), 'Content-Type': m.contentType },
    body,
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

async function openInTab(path: string): Promise<void> {
  const blob = await (await fetch(mediaUrl(path), { headers: await mediaHeaders() })).blob();
  window.open(URL.createObjectURL(blob), '_blank');
}

export const playVideo = openInTab;
export const shareMedia = openInTab;
export function clearFamilyFiles(): void {}
