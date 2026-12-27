import { File, Paths } from 'expo-file-system';

/** Deletes the copies of a photo made to read it. Only ever touches Valere's own temporary folder, never the photo library. */
export function deleteCopies(uris: string[]): void {
  for (const uri of new Set(uris)) {
    try {
      if (!uri.startsWith(Paths.cache.uri)) continue;
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // The phone clears this folder by itself in time.
    }
  }
}
