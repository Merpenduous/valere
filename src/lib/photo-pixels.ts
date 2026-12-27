// Turns a JPEG into brightness, for reading a barcode in it.
import { decode } from 'jpeg-js';

import type { GrayImage } from './barcode-read';

export function base64Bytes(base64: string): Uint8Array {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export function jpegToGray(bytes: Uint8Array): GrayImage {
  const { width, height, data } = decode(bytes, { useTArray: true, formatAsRGBA: false });
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 3) gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  return { width, height, data: gray };
}
