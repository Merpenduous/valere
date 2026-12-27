import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { forgetPushToken, pushTokenKey, refreshPushToken, removePushToken, savePushToken } from '../push-token';
import { NO_REMINDERS, saveReminders } from '../reminders';

jest.mock('../local-storage', () => ({}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'project' } } } } }));
jest.mock('../firebase', () => ({ firebase: { db: {} } }));

const mockWorld = { docs: new Map<string, Record<string, unknown>>(), token: 'ExponentPushToken[here]', permission: 'granted', offline: false, lateWrite: false, writes: 0, gaveUp: 0, asked: [] as unknown[] };
const mockNet = async () => {
  if (mockWorld.offline) throw new Error('offline');
};
jest.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  serverTimestamp: () => 'now',
  getDoc: async (path: string) => {
    await mockNet();
    return { data: () => mockWorld.docs.get(path) };
  },
  setDoc: async (path: string, x: Record<string, unknown>) => {
    await mockNet();
    mockWorld.writes++;
    mockWorld.docs.set(path, x);
    if (mockWorld.lateWrite) throw new Error('Took too long.');
  },
  deleteDoc: async (path: string) => {
    await mockNet();
    mockWorld.docs.delete(path);
  },
}));
jest.mock('../notifications', () => ({
  notifications: () => ({
    getExpoPushTokenAsync: async (options: unknown) => {
      mockWorld.asked.push(options);
      return { type: 'expo', data: mockWorld.token };
    },
    unregisterForNotificationsAsync: async () => void mockWorld.gaveUp++,
  }),
  getPermission: async () => mockWorld.permission,
  makeChannels: async () => undefined,
}));

const PATH = 'users/u/private/push';
const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  Object.assign(mockWorld, { docs: new Map(), token: 'ExponentPushToken[here]', permission: 'granted', offline: false, lateWrite: false, writes: 0, gaveUp: 0, asked: [] });
});

describe('this phone’s push address', () => {
  it('is saved where only its owner can read it, and only when it changed', async () => {
    await savePushToken('u');
    expect(mockWorld.asked).toEqual([{ projectId: 'project' }]);
    expect(mockWorld.docs.get(PATH)).toMatchObject({ token: 'ExponentPushToken[here]', offsetMin: -new Date().getTimezoneOffset() });
    await savePushToken('u');
    expect(mockWorld.writes).toBe(1);
    mockWorld.token = 'ExponentPushToken[new]';
    await savePushToken('u');
    expect(mockWorld.docs.get(PATH)?.token).toBe('ExponentPushToken[new]');
  });

  it('is only refreshed for someone who has the alerts on and allows them', async () => {
    await refreshPushToken('u');
    expect(mockWorld.writes).toBe(0);
    saveReminders('u', { ...NO_REMINDERS, nudges: true });
    mockWorld.permission = 'denied';
    await refreshPushToken('u');
    expect(mockWorld.writes).toBe(0);
    mockWorld.permission = 'granted';
    await refreshPushToken('u');
    expect(mockWorld.writes).toBe(1);
    mockWorld.offline = true;
    await expect(refreshPushToken('u')).resolves.toBeUndefined();
  });

  it('goes when the alerts are turned off, and says so when it can’t', async () => {
    await savePushToken('u');
    mockWorld.offline = true;
    await expect(removePushToken('u')).rejects.toThrow();
    expect(kept.has(pushTokenKey('u'))).toBe(true);
    mockWorld.offline = false;
    await removePushToken('u');
    expect(mockWorld.docs.has(PATH)).toBe(false);
    expect(kept.has(pushTokenKey('u'))).toBe(false);
  });

  it('goes on signing out, but never another phone’s', async () => {
    await savePushToken('u');
    await forgetPushToken('u');
    expect(mockWorld.docs.has(PATH)).toBe(false);
    await savePushToken('u');
    mockWorld.docs.set(PATH, { token: 'ExponentPushToken[other phone]' });
    await forgetPushToken('u');
    expect(mockWorld.docs.get(PATH)?.token).toBe('ExponentPushToken[other phone]');
    expect(mockWorld.gaveUp).toBe(0);
  });

  it('is given up by the phone when signing out with no signal', async () => {
    await savePushToken('u');
    mockWorld.offline = true;
    await expect(forgetPushToken('u')).resolves.toBeUndefined();
    expect(mockWorld.gaveUp).toBe(1);
    expect(kept.has(pushTokenKey('u'))).toBe(false);
  });

  it('is taken back by a sign-out in the middle of saving it', async () => {
    const save = savePushToken('u');
    await forgetPushToken('u');
    await save;
    expect(mockWorld.docs.has(PATH)).toBe(false);
    expect(kept.has(pushTokenKey('u'))).toBe(false);
  });

  it('is taken back at the next start when it arrived although turning the alerts on seemed to fail', async () => {
    mockWorld.lateWrite = true;
    await expect(savePushToken('u')).rejects.toThrow();
    expect(mockWorld.docs.has(PATH)).toBe(true);
    // The switch is still off, so nothing may come to this phone.
    await refreshPushToken('u');
    expect(mockWorld.docs.has(PATH)).toBe(false);
  });

  it('goes under its old name too, when the new one never reached the server', async () => {
    await savePushToken('u');
    mockWorld.token = 'ExponentPushToken[new]';
    mockWorld.offline = true;
    await expect(savePushToken('u')).rejects.toThrow();
    mockWorld.offline = false;
    await removePushToken('u');
    expect(mockWorld.docs.has(PATH)).toBe(false);
  });

  it('is not looked for when it was never saved', async () => {
    mockWorld.offline = true;
    await forgetPushToken('u');
    expect(mockWorld.gaveUp).toBe(0);
  });
});
