// Inviting a partner with a QR code. The code holds a link to the join screen,
// so a phone's own camera app may open Valere with it too.
import './local-storage';

/** What the QR code says: Valere's own link to the join screen, with the group's invite code in it. */
export function inviteLink(code: string): string {
  return `valere://group/join?code=${encodeURIComponent(code)}`;
}

/** An invite code as people type it or a link carries it: no spaces, all capitals. Null when it can't be one. */
export function cleanCode(text: string | null | undefined): string | null {
  const code = (text ?? '').replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9]{4,12}$/.test(code) ? code : null;
}

/** The invite code in a scanned QR code or an opened link. Null when it is not a Valere invite. */
export function readInvite(text: string | null | undefined): string | null {
  const query = /^valere:\/{2,3}group\/join\/?\?([^#]*)/i.exec((text ?? '').trim())?.[1];
  const code = query?.split('&').find((part) => part.startsWith('code='))?.slice('code='.length);
  if (!code) return null;
  try {
    return cleanCode(decodeURIComponent(code));
  } catch {
    return null;
  }
}

// ---------- An invite opened before there is an account to join with ----------

const KEY = 'valere.invite';
/** Long enough to sign in and answer the setup questions. After that it would only come as a surprise. */
const KEEP_MS = 60 * 60 * 1000;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Keeps an invite until the person has signed in and set up. */
export function holdInvite(code: string, now = Date.now()) {
  localStorage.setItem(KEY, JSON.stringify({ code, at: now }));
  changed();
}

export function heldInvite(now = Date.now()): string | null {
  try {
    const { code, at } = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
    const age = now - at;
    return age >= 0 && age < KEEP_MS ? cleanCode(code) : null;
  } catch {
    return null;
  }
}

/** The invite being kept, once: it is forgotten as it is handed over. */
export function takeInvite(now = Date.now()): string | null {
  const code = heldInvite(now);
  localStorage.removeItem(KEY);
  if (code) changed();
  return code;
}

export function onHeldInvite(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---------- Words ----------

/** "Sam", "Sam and Alex", "Sam, Alex and Kim". */
export function listNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
