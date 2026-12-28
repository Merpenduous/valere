// The phone's Bluetooth, cut down to what the scale needs. The web version is
// scale-link.web.ts. Nothing heard here is written to a log.
import { PermissionsAndroid, Platform, TurboModuleRegistry } from 'react-native';
import type { BleState } from 'react-native-ble-manager';

import { looksLikeScale, SCALE_INBOX, SCALE_SERVICE, shortUuid } from './scale-protocol';
import type { LinkReady, OpenScale, ScaleLink } from './scale-reader';

/** A scale that has gone back to sleep never answers, and an iPhone would wait for it for ever. */
const OPEN_FOR_MS = 20_000;

type Ble = (typeof import('react-native-ble-manager'))['default'];

let started: Promise<Ble> | null = null;

/** The library throws as it loads in an app built without it, so look first. */
function hasBluetooth(): boolean {
  try {
    return TurboModuleRegistry.get('BleManager') != null;
  } catch {
    return false;
  }
}

function ble(): Promise<Ble> {
  started ??= (async () => {
    const manager = (await import('react-native-ble-manager')).default;
    // Weigh-ins are private, so the library logs nothing.
    await manager.start({ showAlert: false, logLevel: 'none' });
    return manager;
  })();
  started.catch(() => {
    started = null;
  });
  return started;
}

/** Android asks for "nearby devices", or on Android 11 and older for location, which is how those find Bluetooth devices. */
async function allowed(): Promise<boolean> {
  if (Platform.OS !== 'android') return true; // iPhone asks by itself when Bluetooth starts.
  const P = PermissionsAndroid.PERMISSIONS;
  const need = Number(Platform.Version) >= 31 ? [P.BLUETOOTH_SCAN, P.BLUETOOTH_CONNECT] : [P.ACCESS_FINE_LOCATION];
  const got = await PermissionsAndroid.requestMultiple(need);
  return need.every((p) => got[p] === PermissionsAndroid.RESULTS.GRANTED);
}

/** Whether Bluetooth is on. An iPhone doesn't know at first, and not until the person answers its question. */
async function state(manager: Ble): Promise<BleState | 'unknown'> {
  return new Promise((resolve) => {
    const done = (s: BleState | 'unknown') => {
      clearTimeout(timer);
      sub.remove();
      resolve(s);
    };
    const sub = manager.onDidUpdateState(({ state: s }) => {
      if (!['unknown', 'resetting', 'turning_on', 'turning_off'].includes(s)) done(s);
    });
    const timer = setTimeout(() => done('unknown'), 60_000);
    manager.checkState();
  });
}

export const scaleLink: ScaleLink = {
  available: hasBluetooth(),

  async prepare(): Promise<LinkReady> {
    if (!hasBluetooth()) return 'unsupported';
    if (!(await allowed())) return 'denied';
    const s = await state(await ble());
    if (s === 'on') return 'ready';
    if (s === 'unauthorized') return 'denied';
    return s === 'unsupported' ? 'unsupported' : 'off';
  },

  async scan(onFound) {
    const manager = await ble();
    const sub = manager.onDiscoverPeripheral((d) => {
      if (looksLikeScale(d.advertising?.serviceUUIDs)) onFound(d.id);
    });
    try {
      // Every device is heard and all but the scale ignored: some Android phones miss a service named only in a device's second announcement.
      const { BleScanMode } = await import('react-native-ble-manager');
      await manager.scan({ allowDuplicates: true, scanMode: BleScanMode.LowLatency });
    } catch (e) {
      sub.remove();
      throw e;
    }
    return async () => {
      sub.remove();
      await manager.stopScan().catch(() => undefined);
    };
  },

  async open(id, onMessage, onGone): Promise<OpenScale | null> {
    const manager = await ble();
    const subs = [
      manager.onDidUpdateValueForCharacteristic((e) => {
        if (e.peripheral === id && shortUuid(e.service) === SCALE_SERVICE) onMessage(e.value.map((b) => b & 0xff));
      }),
      manager.onDisconnectPeripheral((e) => {
        if (e.peripheral === id) onGone();
      }),
    ];
    const close = async () => {
      subs.forEach((s) => s.remove());
      await manager.disconnect(id).catch(() => undefined);
    };
    const connect = async (): Promise<OpenScale | null> => {
      await manager.connect(id);
      const info = await manager.retrieveServices(id);
      const chars = (info.characteristics ?? []).filter((c) => shortUuid(c.service) === SCALE_SERVICE);
      const talks = chars.filter((c) => c.properties.Notify || c.properties.Indicate);
      const inbox = chars.find((c) => shortUuid(c.characteristic) === SCALE_INBOX);
      if (!talks.length) return null;
      for (const c of talks) await manager.startNotification(id, c.service, c.characteristic);
      return {
        close,
        async send(frames) {
          if (!inbox) return;
          for (const f of frames) {
            if (inbox.properties.Write) await manager.write(id, inbox.service, inbox.characteristic, f, 20);
            else await manager.writeWithoutResponse(id, inbox.service, inbox.characteristic, f, 20);
          }
        },
      };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The scale didn’t answer.')), OPEN_FOR_MS);
    });
    try {
      const opening = connect();
      opening.catch(() => undefined); // It may still fail after we've stopped waiting.
      const scale = await Promise.race([opening, tooLong]);
      if (!scale) await close();
      return scale;
    } catch (e) {
      await close();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  },
};
