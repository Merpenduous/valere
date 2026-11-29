// Web version of data-files.ts: a download link and the browser's file picker.
import * as DocumentPicker from 'expo-document-picker';

export async function shareTextFile(name: string, content: string, mimeType: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function pickTextFile(): Promise<{ name: string; text: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['.csv', '.json', '.txt', 'text/*', 'application/json'], multiple: false });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  if (!asset.file) throw new Error('Could not open that file.');
  if (asset.file.size > 20 * 1024 * 1024) throw new Error('That file is over 20 MB. Export a shorter date range and try again.');
  return { name: asset.name, text: await asset.file.text() };
}
