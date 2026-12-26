// Saving an export and reading a picked file on a phone. The web version is data-files.web.ts.
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** Writes the file and opens the share sheet, so it can go to Files, Drive, email or another app. */
export async function shareTextFile(name: string, content: string, mimeType: string): Promise<void> {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(content);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
  await Sharing.shareAsync(file.uri, {
    mimeType,
    dialogTitle: mimeType === 'text/calendar' ? 'Add your workouts to your calendar' : 'Save or send your Valere data',
    UTI: mimeType === 'text/calendar' ? 'com.apple.ical.ics' : mimeType === 'application/json' ? 'public.json' : 'public.comma-separated-values-text',
  });
}

/** Opens the file picker. Returns the file's name and text, or null when the person backs out. */
export async function pickTextFile(): Promise<{ name: string; text: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({
    // Some apps label CSV as plain text or a generic file, so accept anything and check the contents.
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  if ((asset.size ?? 0) > 20 * 1024 * 1024) throw new Error('That file is over 20 MB. Export a shorter date range and try again.');
  const text = await new File(asset.uri).text();
  return { name: asset.name, text };
}
