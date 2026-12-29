const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

/**
 * Android 11 and older find Bluetooth devices through the location permission;
 * newer ones don't need it. The Bluetooth library asks for location on every
 * version, so replace its lines with ones that stop at Android 11 (API 30).
 *
 * If Valere ever tracks runs by GPS, it needs location on every version: take
 * this plugin out then, or the limit here wins.
 */
module.exports = function withOldAndroidLocation(config) {
  return withAndroidManifest(config, (c) => {
    AndroidConfig.Manifest.ensureToolsAvailable(c.modResults);
    const manifest = c.modResults.manifest;
    const location = ['android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION'];
    for (const key of ['uses-permission', 'uses-permission-sdk-23']) {
      manifest[key] = (manifest[key] ?? []).filter((p) => !location.includes(p.$['android:name']));
      if (!manifest[key].length) delete manifest[key];
    }
    manifest['uses-permission'] = [
      ...(manifest['uses-permission'] ?? []),
      ...location.map((name) => ({ $: { 'android:name': name, 'android:maxSdkVersion': '30', 'tools:node': 'replace' } })),
    ];
    return c;
  });
};
