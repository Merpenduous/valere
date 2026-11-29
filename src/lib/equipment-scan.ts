import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

/** Longest side sent to Val. Big enough to read a machine's placard, small enough to upload fast. */
const MAX_SIDE = 1280;

export type ScanPhoto = { base64: string; mediaType: 'image/jpeg'; uri: string };

export type PhotoOutcome =
  | { kind: 'photo'; photo: ScanPhoto }
  | { kind: 'cancelled' }
  | { kind: 'denied'; canAskAgain: boolean };

/**
 * Take a photo with the camera (or pick one from the library) and shrink it to
 * a JPEG small enough to send. Asks for camera permission only when needed.
 */
export async function getPhoto(source: 'camera' | 'library'): Promise<PhotoOutcome> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { kind: 'denied', canAskAgain: perm.canAskAgain };
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsEditing: false };
  const result =
    source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets?.length) return { kind: 'cancelled' };

  const asset = result.assets[0];
  const context = ImageManipulator.manipulate(asset.uri);
  const longest = Math.max(asset.width || 0, asset.height || 0);
  if (longest > MAX_SIDE) {
    context.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ base64: true, compress: 0.7, format: SaveFormat.JPEG });
  if (!saved.base64) throw new Error('Could not read that photo. Try again.');
  return { kind: 'photo', photo: { base64: saved.base64, mediaType: 'image/jpeg', uri: saved.uri } };
}
