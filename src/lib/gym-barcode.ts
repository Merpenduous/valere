// The gym barcode kept on this phone, so the keytag can stay at home. It works
// like a membership card, so it is never uploaded, never shared with a group
// and never put in a backup file. One per person, and wiped with everything
// else Valere keeps on the phone (the keys start "valere.").
import './local-storage';

import { type Barcode, barWidths, KIND_NAME, readWidths, sameBarcode } from './barcode';
import { qrSquares } from './barcode-qr';

export function gymBarcodeKey(userId: string): string {
  return `valere.gymBarcode.${userId}`;
}
/** Who is signed in on this phone, so their barcode can be shown while a weak signal holds up signing back in. Cleared on sign-out. */
const OWNER_KEY = 'valere.gymBarcodeOwner';

/** Longest value kept. The most a QR code on a tag would ever hold. */
const MAX_VALUE = 1200;

/** Whether the barcode Valere draws reads back as the very same one. */
export function drawsTheSame(b: Barcode): boolean {
  if (b.kind === 'qr') return qrSquares(b.value) !== null;
  const run = barWidths(b);
  const back = run && readWidths(run);
  return !!back && sameBarcode(back, b);
}

/** A stored barcode made safe, or null when any part of it is not as it was saved: a wrong barcode is worse than none. */
export function cleanBarcode(x: unknown): Barcode | null {
  const o = x as Partial<Barcode> | null;
  if (!o || typeof o !== 'object' || typeof o.kind !== 'string' || !(o.kind in KIND_NAME)) return null;
  if (typeof o.value !== 'string' || !o.value || o.value.length > MAX_VALUE) return null;
  const b: Barcode = { kind: o.kind, value: o.value };
  if (o.kind === 'code128') {
    if (!Array.isArray(o.codes) || !o.codes.every((c) => Number.isInteger(c))) return null;
    b.codes = [...o.codes];
  }
  return drawsTheSame(b) ? b : null;
}

export function loadGymBarcode(userId: string): Barcode | null {
  try {
    return cleanBarcode(JSON.parse(localStorage.getItem(gymBarcodeKey(userId)) ?? 'null'));
  } catch {
    return null;
  }
}

/** Keeps the barcode, in place of any other. Throws when the phone can't, so nobody leaves their keytag at home by mistake. */
export function saveGymBarcode(userId: string, barcode: Barcode): void {
  const failed = new Error('This phone could not save your barcode. Keep your keytag with you and try again.');
  if (!cleanBarcode(barcode)) throw failed;
  try {
    localStorage.setItem(gymBarcodeKey(userId), JSON.stringify(barcode));
  } catch {
    throw failed;
  }
  const back = loadGymBarcode(userId);
  if (!back || !sameBarcode(back, barcode)) throw failed;
}

export function removeGymBarcode(userId: string): void {
  try {
    localStorage.removeItem(gymBarcodeKey(userId));
  } catch {
    // The screen reads it again afterwards and shows what is really there.
  }
}

/** Notes who is signed in, or that nobody is. */
export function rememberOwner(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(OWNER_KEY, userId);
    else localStorage.removeItem(OWNER_KEY);
  } catch {
    // Only the shortcut for a weak signal is lost.
  }
}

/** The barcode of whoever was signed in when Valere was last open. */
export function ownerBarcode(): Barcode | null {
  try {
    const id = localStorage.getItem(OWNER_KEY);
    return id ? loadGymBarcode(id) : null;
  } catch {
    return null;
  }
}
