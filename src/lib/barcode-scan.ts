// Taking a photo of a keytag and reading the barcode in it. All of it happens
// on the phone: the photo is never sent anywhere, and the copies made to read
// it are deleted straight after.
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { Barcode } from './barcode';
import { type GrayImage, readBarcode } from './barcode-read';
import { base64Bytes, jpegToGray } from './photo-pixels';
import { deleteCopies } from './photo-copies';

/** Longest side read. Enough for the thin lines on a tag, small enough to read in a second or two. */
const SIDE = 1200;

export type BarcodeScan =
  | { kind: 'found'; barcode: Barcode }
  | { kind: 'nothing' }
  | { kind: 'cancelled' }
  | { kind: 'denied'; canAskAgain: boolean };

type Crop = { originX: number; originY: number; width: number; height: number };

/** The photo, or its middle, as brightness. */
async function pixels(uri: string, width: number, height: number, crop: Crop | null, copies: string[]) {
  const context = ImageManipulator.manipulate(uri);
  if (crop) context.crop(crop);
  const w = crop?.width ?? width;
  const h = crop?.height ?? height;
  if (Math.max(w, h) > SIDE) context.resize(w >= h ? { width: SIDE } : { height: SIDE });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ base64: true, compress: 0.9, format: SaveFormat.JPEG });
  copies.push(saved.uri);
  if (!saved.base64) throw new Error('Could not open that photo. Try again.');
  return jpegToGray(base64Bytes(saved.base64));
}

/** Take a photo of a barcode (or pick one) and read it with `read`. `onPhoto` is called once there is a photo to work on. */
export async function scanBarcode(source: 'camera' | 'library', onPhoto?: () => void, read: (img: GrayImage) => Barcode | null = readBarcode): Promise<BarcodeScan> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { kind: 'denied', canAskAgain: perm.canAskAgain };
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.9, allowsEditing: false };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets?.length) return { kind: 'cancelled' };

  const { uri, width, height } = result.assets[0];
  const copies = [uri];
  try {
    onPhoto?.();
    // Reading keeps the phone busy for a moment, so let the screen say so first.
    await new Promise((r) => setTimeout(r, 60));
    const whole = read(await pixels(uri, width, height, null, copies));
    if (whole) return { kind: 'found', barcode: whole };
    if (Math.max(width, height) > SIDE * 1.25) {
      // A tag held too far away: look again at just the middle, with nothing shrunk away.
      const w = Math.round(width / 2);
      const h = Math.round(height / 2);
      const crop = { originX: Math.floor((width - w) / 2), originY: Math.floor((height - h) / 2), width: w, height: h };
      const middle = read(await pixels(uri, width, height, crop, copies));
      if (middle) return { kind: 'found', barcode: middle };
    }
    return { kind: 'nothing' };
  } finally {
    deleteCopies(copies);
  }
}
