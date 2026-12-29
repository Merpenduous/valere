// Reading and drawing QR codes. Everything here runs on the phone.
import BarcodeFormat from '@zxing/library/cjs/core/BarcodeFormat';
import BinaryBitmap from '@zxing/library/cjs/core/BinaryBitmap';
import HybridBinarizer from '@zxing/library/cjs/core/common/HybridBinarizer';
import DecodeHintType from '@zxing/library/cjs/core/DecodeHintType';
import ErrorCorrectionLevel from '@zxing/library/cjs/core/qrcode/decoder/ErrorCorrectionLevel';
import Encoder from '@zxing/library/cjs/core/qrcode/encoder/Encoder';
import QRCodeReader from '@zxing/library/cjs/core/qrcode/QRCodeReader';
import ResultMetadataType from '@zxing/library/cjs/core/ResultMetadataType';
import RGBLuminanceSource from '@zxing/library/cjs/core/RGBLuminanceSource';
import StringEncoding from '@zxing/library/cjs/core/util/StringEncoding';

import type { Barcode } from './barcode';
import type { GrayImage } from './barcode-read';

// Text in a QR code is turned to and from bytes here, not by the phone's own
// TextDecoder: that one doesn't know every name the library asks it for, and
// a code would then not be read on a phone though it is in a browser.
StringEncoding.customDecoder = (bytes, encoding) => {
  const name = encoding.toLowerCase().replace(/[^a-z0-9]/g, '');
  const latin = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  if (name === 'iso88591' || name === 'ascii' || name === 'usascii') return latin;
  // Fails on bytes that are not UTF-8, and then the code is not read at all.
  if (name === 'utf8') return decodeURIComponent(latin.replace(/[%\u0080-\u00ff]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`));
  throw new Error(`Not a kind of text Valentior reads: ${encoding}`);
};
StringEncoding.customEncoder = (text) => {
  const utf8 = encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return Uint8Array.from(utf8, (c) => c.charCodeAt(0));
};

type Read = { value: string; bytes: string | null };

function readQrRaw(img: GrayImage): Read | null {
  const source = new RGBLuminanceSource(new Uint8ClampedArray(img.data), img.width, img.height);
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.TRY_HARDER, true],
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]],
  ]);
  try {
    const res = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)), hints);
    const parts = res.getResultMetadata()?.get(ResultMetadataType.BYTE_SEGMENTS) as Uint8Array[] | undefined;
    const value = res.getText();
    return value ? { value, bytes: parts?.length ? parts.map((p) => Array.from(p).join()).join() : null } : null;
  } catch {
    // Nothing found, or not enough of it to be sure.
    return null;
  }
}

/** The squares of a QR code holding this text: true is dark. Null when it is too long to fit. */
export function qrSquares(value: string): boolean[][] | null {
  try {
    const m = Encoder.encode(value, ErrorCorrectionLevel.M).getMatrix();
    return Array.from({ length: m.getHeight() }, (_, y) => Array.from({ length: m.getWidth() }, (_, x) => m.get(x, y) === 1));
  } catch {
    return null;
  }
}

/** A drawn QR code as a small picture, for reading it back. */
export function squaresToGray(squares: boolean[][], scale = 4, quiet = 4): GrayImage {
  const size = (squares.length + quiet * 2) * scale;
  const data = new Uint8Array(size * size).fill(255);
  squares.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++) data.fill(0, ((y + quiet) * scale + dy) * size + (x + quiet) * scale, ((y + quiet) * scale + dy) * size + (x + quiet + 1) * scale);
    }),
  );
  return { width: size, height: size, data };
}

/**
 * Finds a QR code in a picture. Only given back when the one Valere would draw
 * holds the same thing: letters outside plain English can be stored more than
 * one way, so for those the stored bytes have to match too.
 */
export function readQr(img: GrayImage): Barcode | null {
  const found = readQrRaw(img);
  if (!found) return null;
  const squares = qrSquares(found.value);
  const again = squares && readQrRaw(squaresToGray(squares));
  if (!again || again.value !== found.value) return null;
  if (/[^\u0000-\u007f]/.test(found.value) && again.bytes !== found.bytes) return null;
  return { kind: 'qr', value: found.value };
}
