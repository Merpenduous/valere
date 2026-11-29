import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

export type ScreenEvent = { kind: 'screenOn' | 'screenOff' | 'unlock' | 'lock'; time: number };

type Native = {
  isSupported(): boolean;
  hasAccess(): boolean;
  openAccessSettings(): void;
  getEvents(startMs: number, endMs: number): Promise<ScreenEvent[]>;
};

// Missing on iOS, web and older builds without the module; callers then fall back to manual entry.
const native = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('ScreenEvents') : null;

/** True when this phone can report screen on/off times (Android 9 and up, with a build that has the module). */
export function screenEventsSupported(): boolean {
  try {
    return native?.isSupported() ?? false;
  } catch {
    return false;
  }
}

export function hasScreenEventAccess(): boolean {
  try {
    return native?.hasAccess() ?? false;
  } catch {
    return false;
  }
}

export function openScreenEventSettings(): void {
  native?.openAccessSettings();
}

export async function getScreenEvents(startMs: number, endMs: number): Promise<ScreenEvent[]> {
  if (!native) return [];
  return native.getEvents(startMs, endMs);
}
