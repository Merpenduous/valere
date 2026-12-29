import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { layoutBarcode } from '../barcode-layout';
import { qrSquares, readQr, squaresToGray } from '../barcode-qr';
import { readQrPhoto } from '../barcode-read';
import { cleanCode, heldInvite, holdInvite, inviteLink, listNames, onHeldInvite, readInvite, takeInvite } from '../invite';
import { linkToScreen } from '../launch-barcode';
import { jpegToGray } from '../photo-pixels';
import { invitePhoto } from '../testing/keytag-photos';

jest.mock('../local-storage', () => ({}));
const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  },
});

const CODE = 'EARLYB2D';
const HOUR = 60 * 60 * 1000;

beforeEach(() => kept.clear());

describe('the invite in a QR code', () => {
  it('reads back as the code that went in', () => {
    const squares = qrSquares(inviteLink(CODE));
    const back = squares && readQr(squaresToGray(squares));
    expect(readInvite(back?.value)).toBe(CODE);
  });

  it('is read from a tilted photo of a phone showing it', () => {
    const found = readQrPhoto(jpegToGray(invitePhoto()));
    expect(readInvite(found?.value)).toBe(CODE);
  });

  it('draws big enough squares to photograph on a small phone', () => {
    const drawing = layoutBarcode({ kind: 'qr', value: inviteLink(CODE) }, { width: 280, height: 280 }, 2);
    expect(Math.min(...(drawing?.boxes ?? []).map((b) => b.height))).toBeGreaterThanOrEqual(6);
  });

  it('is a link to a screen, so the gym barcode does not cover it at launch', () => {
    expect(linkToScreen(inviteLink(CODE))).toBe(true);
  });
});

describe('reading an invite', () => {
  it('takes the link however it is written', () => {
    for (const link of [`valere://group/join?code=${CODE}`, `VALERE://group/join/?code=earlyb2d`, `valere:///group/join?from=x&code=${CODE}#top`, ` valere://group/join?code=${CODE}\n`]) {
      expect(readInvite(link)).toBe(CODE);
    }
  });

  it('turns down anything that is not a Valentior invite', () => {
    for (const other of [
      null,
      undefined,
      '',
      CODE,
      '036000291452',
      'https://example.com/group/join?code=EARLYB2D',
      'valere://plan?code=EARLYB2D',
      'valere://group/join',
      'valere://group/join?code=',
      'valere://group/join?code=%E0%A4%A',
      'valere://group/join?code=../../you',
      'valere://group/join?xcode=EARLYB2D',
      'notvalere://group/join?code=EARLYB2D',
    ]) {
      expect(readInvite(other)).toBeNull();
    }
  });

  it('cleans up a typed code', () => {
    expect(cleanCode(' earl yb2d ')).toBe(CODE);
    expect(cleanCode('abc')).toBeNull();
    expect(cleanCode('hello, there')).toBeNull();
    expect(cleanCode(undefined)).toBeNull();
  });
});

describe('an invite opened before signing in', () => {
  it('is handed over once', () => {
    holdInvite(CODE, 1000);
    expect(heldInvite(2000)).toBe(CODE);
    expect(takeInvite(2000)).toBe(CODE);
    expect(takeInvite(2000)).toBeNull();
  });

  it('is forgotten after an hour, and when the clock has gone back', () => {
    holdInvite(CODE, HOUR);
    expect(heldInvite(2 * HOUR - 1)).toBe(CODE);
    expect(heldInvite(2 * HOUR)).toBeNull();
    expect(heldInvite(HOUR - 1)).toBeNull();
  });

  it('is nothing when what was stored is damaged', () => {
    for (const bad of ['{', 'null', '7', '{"code":"EARLYB2D"}', `{"code":"<x>","at":${Date.now()}}`]) {
      kept.set('valere.invite', bad);
      expect(heldInvite()).toBeNull();
    }
  });

  it('tells the sign-in screen when it comes and goes', () => {
    const heard = jest.fn();
    const stop = onHeldInvite(heard);
    holdInvite(CODE);
    takeInvite();
    takeInvite();
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    holdInvite(CODE);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

it('lists names the way people say them', () => {
  expect(listNames([])).toBe('');
  expect(listNames(['Sam'])).toBe('Sam');
  expect(listNames(['You', 'Sam'])).toBe('You and Sam');
  expect(listNames(['You', 'Sam', 'Kim'])).toBe('You, Sam and Kim');
});
