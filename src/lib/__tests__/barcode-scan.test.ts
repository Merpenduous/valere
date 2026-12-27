import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { scanBarcode } from '../barcode-scan';
import { keytagPhoto, keytagValues } from '../testing/keytag-photos';

const mockPermission = jest.fn<() => Promise<{ granted: boolean; canAskAgain: boolean }>>();
const mockPick = jest.fn<(from: string) => Promise<unknown>>();
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: () => mockPermission(),
  launchCameraAsync: () => mockPick('camera'),
  launchImageLibraryAsync: () => mockPick('library'),
}));

/** What each look at the photo gives back, in order. */
let mockLooks: string[] = [];
const mockCrops: unknown[] = [];
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => ({
      crop: (c: unknown) => mockCrops.push(c),
      resize: () => undefined,
      renderAsync: async () => ({ saveAsync: async () => ({ uri: `file:///cache/copy-${mockLooks.length}.jpg`, base64: mockLooks.shift() }) }),
    }),
  },
}));

const mockDeleted: string[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  // A plain function, since a mock can't hold a class with typed fields.
  File: function (mockUri: string) {
    return { exists: true, delete: () => mockDeleted.push(mockUri) };
  },
}));

const TAG = keytagPhoto('code128');
/** A plain gray photo. */
const { encode } = jest.requireActual<typeof import('jpeg-js')>('jpeg-js');
const BLANK = btoa(String.fromCharCode(...encode({ width: 320, height: 240, data: new Uint8Array(320 * 240 * 4).fill(180) }, 60).data));
const shot = (uri = 'file:///cache/ImagePicker/shot.jpg', width = 800, height = 600) => ({ canceled: false, assets: [{ uri, width, height }] });

beforeEach(() => {
  mockPermission.mockReset().mockResolvedValue({ granted: true, canAskAgain: true });
  mockPick.mockReset().mockResolvedValue(shot());
  mockLooks = [];
  mockCrops.length = 0;
  mockDeleted.length = 0;
});

describe('scanning a keytag', () => {
  it('reads the barcode and deletes every copy of the photo', async () => {
    mockLooks = [TAG];
    const onPhoto = jest.fn();
    expect(await scanBarcode('camera', onPhoto)).toMatchObject({ kind: 'found', barcode: { kind: 'code128', value: keytagValues().code128 } });
    expect(onPhoto).toHaveBeenCalledTimes(1);
    expect(mockDeleted.sort()).toEqual(['file:///cache/ImagePicker/shot.jpg', 'file:///cache/copy-1.jpg']);
  });

  it('never deletes the person’s own photo', async () => {
    mockPick.mockResolvedValue(shot('file:///storage/emulated/0/DCIM/tag.jpg'));
    mockLooks = [TAG];
    await scanBarcode('library');
    expect(mockDeleted).toEqual(['file:///cache/copy-1.jpg']);
    expect(mockPermission).not.toHaveBeenCalled();
  });

  it('says when the camera is off, and whether asking again can help', async () => {
    mockPermission.mockResolvedValue({ granted: false, canAskAgain: false });
    expect(await scanBarcode('camera')).toEqual({ kind: 'denied', canAskAgain: false });
    expect(mockPick).not.toHaveBeenCalled();
  });

  it('does nothing when the person backs out of the camera', async () => {
    mockPick.mockResolvedValue({ canceled: true, assets: null });
    expect(await scanBarcode('camera')).toEqual({ kind: 'cancelled' });
  });

  it('looks again at the middle of a big photo before giving up, and still deletes the copies', async () => {
    mockPick.mockResolvedValue(shot(undefined, 4000, 3000));
    mockLooks = [BLANK, TAG];
    expect(await scanBarcode('camera')).toMatchObject({ kind: 'found' });
    expect(mockCrops).toEqual([{ originX: 1000, originY: 750, width: 2000, height: 1500 }]);
    mockLooks = [BLANK, BLANK];
    mockDeleted.length = 0;
    expect(await scanBarcode('camera')).toEqual({ kind: 'nothing' });
    expect(mockDeleted).toHaveLength(3);
  });

  it('deletes the copies when the photo can’t be opened', async () => {
    mockLooks = ['bm90IGEgcGljdHVyZQ=='];
    await expect(scanBarcode('camera')).rejects.toThrow();
    expect(mockDeleted).toHaveLength(2);
  });
});
