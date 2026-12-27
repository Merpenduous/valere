import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { Barcode } from '../barcode';
import { buildBackup } from '../data-transfer';
import { cleanBarcode, gymBarcodeKey, loadGymBarcode, ownerBarcode, rememberOwner, removeGymBarcode, saveGymBarcode } from '../gym-barcode';

jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
let full = false;
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('full');
      kept.set(k, v);
    },
    removeItem: (k: string) => void kept.delete(k),
  },
});

const tag: Barcode = { kind: 'code39', value: '0004821' };
const card: Barcode = { kind: 'code128', value: '001234', codes: [105, 0, 12, 34, (105 + 0 + 24 + 102) % 103] };

beforeEach(() => {
  kept.clear();
  full = false;
});

describe('the barcode kept on this phone', () => {
  it('comes back exactly as it was saved, one per person', () => {
    saveGymBarcode('ana', tag);
    saveGymBarcode('ben', card);
    expect(loadGymBarcode('ana')).toEqual(tag);
    expect(loadGymBarcode('ben')).toEqual(card);
    expect(loadGymBarcode('cy')).toBeNull();
  });

  it('is replaced by a new one, and removed for good', () => {
    saveGymBarcode('ana', tag);
    saveGymBarcode('ana', card);
    expect(loadGymBarcode('ana')).toEqual(card);
    removeGymBarcode('ana');
    expect(loadGymBarcode('ana')).toBeNull();
    expect(kept.size).toBe(0);
  });

  it('says so when it could not be saved, and leaves the old one alone', () => {
    saveGymBarcode('ana', tag);
    full = true;
    expect(() => saveGymBarcode('ana', card)).toThrow('could not save');
    expect(loadGymBarcode('ana')).toEqual(tag);
  });

  it('shows nothing rather than a barcode that was damaged', () => {
    for (const bad of [null, 3, 'x', {}, { kind: 'code39' }, { ...tag, value: 'a*b' }, { ...tag, kind: 'toString' }, { ...card, value: '001235' }, { ...card, codes: [105, 0, 12, 35, 22] }, { kind: 'code128', value: '001234' }, { kind: 'ean13', value: '4006381333930' }, { kind: 'qr', value: '' }]) {
      expect(cleanBarcode(bad)).toBeNull();
    }
    kept.set(gymBarcodeKey('ana'), '{not json');
    expect(loadGymBarcode('ana')).toBeNull();
  });

  it('is wiped when the account is deleted: every key starts "valere."', () => {
    saveGymBarcode('ana', tag);
    rememberOwner('ana');
    expect([...kept.keys()].every((k) => k.startsWith('valere.'))).toBe(true);
  });

  it('is not in a backup file', () => {
    saveGymBarcode('ana', tag);
    expect(JSON.stringify(buildBackup({ profile: null, plan: null, sessions: [] }))).not.toContain(tag.value);
  });

  it('can be shown before signing in finishes, but only to the person still signed in', () => {
    saveGymBarcode('ana', tag);
    expect(ownerBarcode()).toBeNull();
    rememberOwner('ana');
    expect(ownerBarcode()).toEqual(tag);
    rememberOwner('ben');
    expect(ownerBarcode()).toBeNull();
    rememberOwner('ana');
    rememberOwner(null);
    expect(ownerBarcode()).toBeNull();
  });
});
