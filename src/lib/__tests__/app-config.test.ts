// The iOS background modes the app declares. expo-task-manager adds "fetch"
// to every app that includes it; Valere fetches nothing in the background, so
// app.config.ts takes it back out. The whole chain, with the library's own
// plugin in it, is checked with `npx expo config --type introspect`
// (UIBackgroundModes must be exactly ["location"]); this pins the part that
// is Valere's.
import { describe, expect, it } from '@jest/globals';

import appConfig from '../../../app.config';

type Plist = Record<string, unknown>;

/** Run the Info.plist changes app.config.ts itself makes over a plist as the libraries' plugins would leave it. */
async function infoPlist(from: Plist): Promise<Plist> {
  const config = appConfig({ config: {} } as Parameters<typeof appConfig>[0]) as unknown as {
    mods?: { ios?: { infoPlist?: (c: unknown) => Promise<{ modResults: Plist }> } };
  };
  const mod = config.mods?.ios?.infoPlist;
  if (!mod) throw new Error('app.config.ts makes no Info.plist change');
  const out = await mod({ ...config, modResults: from, modRequest: { projectRoot: '/', platformProjectRoot: '/ios', platform: 'ios', modName: 'infoPlist', introspect: true } });
  return out.modResults;
}

describe('iOS background modes', () => {
  it('takes the unused "fetch" mode out and leaves "location"', async () => {
    expect((await infoPlist({ UIBackgroundModes: ['fetch', 'location'] })).UIBackgroundModes).toEqual(['location']);
    expect((await infoPlist({ UIBackgroundModes: ['location', 'fetch'] })).UIBackgroundModes).toEqual(['location']);
    expect((await infoPlist({ UIBackgroundModes: ['location'] })).UIBackgroundModes).toEqual(['location']);
  });

  it('touches nothing else in the plist', async () => {
    const out = await infoPlist({ UIBackgroundModes: ['fetch', 'location'], NSLocationWhenInUseUsageDescription: 'x', CFBundleName: 'Valere' });
    expect(out).toEqual({ UIBackgroundModes: ['location'], NSLocationWhenInUseUsageDescription: 'x', CFBundleName: 'Valere' });
    expect(await infoPlist({ CFBundleName: 'Valere' })).toEqual({ CFBundleName: 'Valere' });
  });

  it('still asks the location library for the background location mode', () => {
    const config = appConfig({ config: {} } as Parameters<typeof appConfig>[0]);
    const location = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === 'expo-location') as [string, Record<string, unknown>] | undefined;
    expect(location?.[1]).toMatchObject({ isIosBackgroundLocationEnabled: true, isAndroidBackgroundLocationEnabled: false });
    expect(config.android?.blockedPermissions).toContain('android.permission.ACCESS_BACKGROUND_LOCATION');
  });
});
