import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { FeedbackImage } from './types';

/**
 * Largest base64 string we store. firestore.rules allows up to 900,000 characters;
 * a Firestore document can hold about 1 MB in all.
 */
export const MAX_IMAGE_BASE64 = 850_000;

/** Tried in order until the JPEG is small enough. Screenshots stay readable at all of them. */
const STEPS = [
  { side: 1600, compress: 0.6 },
  { side: 1280, compress: 0.5 },
  { side: 1024, compress: 0.4 },
  { side: 800, compress: 0.35 },
];

export type FeedbackImageOutcome =
  | { kind: 'image'; image: FeedbackImage; uri: string }
  | { kind: 'cancelled' }
  | { kind: 'denied'; canAskAgain: boolean };

/** Pick a screenshot or photo (or take one) and shrink it to a JPEG that fits in Firestore. */
export async function pickFeedbackImage(source: 'camera' | 'library'): Promise<FeedbackImageOutcome> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { kind: 'denied', canAskAgain: perm.canAskAgain };
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.9, allowsEditing: false };
  const result =
    source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets?.length) return { kind: 'cancelled' };

  const asset = result.assets[0];
  const longest = Math.max(asset.width || 0, asset.height || 0);
  for (const step of STEPS) {
    const context = ImageManipulator.manipulate(asset.uri);
    if (longest > step.side) {
      context.resize(asset.width >= asset.height ? { width: step.side } : { height: step.side });
    }
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ base64: true, compress: step.compress, format: SaveFormat.JPEG });
    if (!saved.base64) break;
    if (saved.base64.length <= MAX_IMAGE_BASE64) {
      return { kind: 'image', uri: saved.uri, image: { base64: saved.base64, width: saved.width, height: saved.height } };
    }
  }
  throw new Error('That picture is too big to attach. Try a different one.');
}
