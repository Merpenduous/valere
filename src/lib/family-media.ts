import { File, FileMode } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { blankPlace, checkVideo, LIMITS } from './family';

/** A picture or video ready to send. */
export type PickedMedia = {
  kind: 'photo' | 'video';
  uri: string;
  ext: 'jpg' | 'mp4' | 'mov';
  contentType: 'image/jpeg' | 'video/mp4' | 'video/quicktime';
  bytes: number;
  width: number;
  height: number;
  seconds?: number;
};

export type PickOutcome = { kind: 'picked'; media: PickedMedia[] } | { kind: 'cancelled' } | { kind: 'denied'; canAskAgain: boolean };

/** Tried in order until the picture is small enough. The first nearly always is. */
const STEPS = [
  { side: 2048, compress: 0.75 },
  { side: 2048, compress: 0.55 },
  { side: 1600, compress: 0.5 },
];

/**
 * Shrinks a picture to a JPEG. Drawing it again also drops everything the
 * camera wrote into the file, including where it was taken.
 */
async function shrink(asset: ImagePicker.ImagePickerAsset): Promise<PickedMedia> {
  const longest = Math.max(asset.width || 0, asset.height || 0);
  for (const step of STEPS) {
    const context = ImageManipulator.manipulate(asset.uri);
    if (longest > step.side) context.resize(asset.width >= asset.height ? { width: step.side } : { height: step.side });
    const saved = await (await context.renderAsync()).saveAsync({ compress: step.compress, format: SaveFormat.JPEG });
    const bytes = await sizeOf(saved.uri);
    if (bytes > 0 && bytes <= LIMITS.photoBytes) {
      return { kind: 'photo', uri: saved.uri, ext: 'jpg', contentType: 'image/jpeg', bytes, width: saved.width, height: saved.height };
    }
  }
  throw new Error('That picture is too big to send. Try a different one.');
}

async function sizeOf(uri: string): Promise<number> {
  if (Platform.OS === 'web') return (await (await fetch(uri)).blob()).size;
  return new File(uri).size ?? 0;
}

/** Choose up to `room` pictures. Needs no permission: the phone only hands over what the person picks. */
export async function pickPhotos(room: number): Promise<PickOutcome> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: room > 1,
    selectionLimit: room,
    orderedSelection: true,
    quality: 1,
  });
  if (res.canceled || !res.assets?.length) return { kind: 'cancelled' };
  const media: PickedMedia[] = [];
  // One at a time: four big pictures at once can run an older phone out of memory.
  for (const a of res.assets.slice(0, room)) media.push(await shrink(a));
  return { kind: 'picked', media };
}

export async function takePhoto(): Promise<PickOutcome> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { kind: 'denied', canAskAgain: perm.canAskAgain };
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  if (res.canceled || !res.assets?.length) return { kind: 'cancelled' };
  return { kind: 'picked', media: [await shrink(res.assets[0])] };
}

/**
 * Choose one video from the phone. iPhones make it a 720p H.264 copy, which is
 * smaller and plays on every phone. Android sends it as it is.
 */
export async function pickVideo(): Promise<PickOutcome> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['videos'],
    videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
  });
  if (res.canceled || !res.assets?.length) return { kind: 'cancelled' };
  const a = res.assets[0];
  // Measured, not a.fileSize: on an iPhone the copy is smaller than the original.
  const bytes = await sizeOf(a.uri);
  const ok = checkVideo({ durationMs: a.duration, bytes });
  if ('error' in ok) throw new Error(ok.error);
  const mov = a.mimeType === 'video/quicktime' || /\.mov$/i.test(a.uri);
  if (Platform.OS !== 'web') removePlace(a.uri);
  return {
    kind: 'picked',
    media: [
      {
        kind: 'video',
        uri: a.uri,
        ext: mov ? 'mov' : 'mp4',
        contentType: mov ? 'video/quicktime' : 'video/mp4',
        bytes,
        width: Math.max(1, Math.round(a.width || 1280)),
        height: Math.max(1, Math.round(a.height || 720)),
        seconds: ok.seconds,
      },
    ],
  };
}

/** The picker hands over its own copy, so this never touches the video in the person's photos. */
function removePlace(uri: string) {
  const handle = new File(uri).open(FileMode.ReadWrite);
  try {
    blankPlace({
      size: handle.size ?? 0,
      read(offset, length) {
        handle.offset = offset;
        return handle.readBytesSync(length);
      },
      write(offset, bytes) {
        handle.offset = offset;
        handle.writeBytesSync(bytes);
      },
    });
  } catch {
    throw new Error('Valentior can’t read that video. Try another one.');
  } finally {
    handle.close();
  }
}
