import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';

import type { Barcode } from '../barcode';
import { linkToScreen, secondsLeft } from '../launch-barcode';

// A made-up number.
const tag: Barcode = { kind: 'code39', value: '0004821' };

let mockUrl: string | null = null;
jest.mock('expo-linking', () => ({ ...jest.requireActual<object>('expo-linking'), getInitialURL: async () => mockUrl }));
let mockSaved: Barcode | null = null;
// Nothing here needs an account, and signing in needs a phone.
jest.mock('../auth', () => ({ useAuth: () => ({ store: null }) }));
jest.mock('../gym-barcode', () => ({ ownerBarcode: () => mockSaved }));

describe('what Valentior opens with', () => {
  /** A fresh start of the app. */
  const start = () => {
    let take!: () => Promise<Barcode | null>;
    jest.isolateModules(() => {
      take = jest.requireActual<typeof import('../launch-barcode')>('../launch-barcode').takeLaunchBarcode;
    });
    return take;
  };
  beforeEach(() => {
    mockUrl = null;
    mockSaved = tag;
  });

  it('is the saved barcode, once for each start', async () => {
    const take = start();
    expect(await take()).toEqual(tag);
    expect(await take()).toBeNull();
    expect(await start()()).toEqual(tag);
  });

  it('is the app as usual when nothing is saved or nobody is signed in', async () => {
    mockSaved = null;
    expect(await start()()).toBeNull();
  });

  it('is the screen a link asked for, when a link opened it', async () => {
    mockUrl = 'valere://group/join?code=ABC123';
    expect(await start()()).toBeNull();
    mockUrl = 'valere://';
    expect(await start()()).toEqual(tag);
  });

  it('tells a link to a screen from one that only opens the app', () => {
    for (const url of ['valere://group/join?code=ABC123', 'valere://workout', 'valere:///plan', 'https://example.com/plan', 'exp://10.0.0.2:8081/--/plan']) expect([url, linkToScreen(url)]).toEqual([url, true]);
    for (const url of [null, '', 'valere://', 'valere:///', 'https://example.com/', 'exp://10.0.0.2:8081', 'valere://expo-development-client/?url=http%3A%2F%2F10.0.0.2%3A8081']) expect([url, linkToScreen(url)]).toEqual([url, false]);
  });

  it('counts whole seconds down to nothing, by the clock', () => {
    expect([0, 1, 999, 1000, 5500, 9000, 9999, 10_000, 60_000].map((ms) => secondsLeft(0, ms))).toEqual([10, 10, 10, 9, 5, 1, 1, 0, 0]);
    // The phone's clock put back while it is up.
    expect(secondsLeft(5000, 0)).toBe(10);
  });
});

describe('the barcode over the app at launch', () => {
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  const React = jest.requireActual<typeof import('react')>('react');
  const { act, create } = jest.requireActual<typeof import('react-test-renderer')>('react-test-renderer');
  const { LaunchBarcode } = jest.requireActual<typeof import('../../components/launch-barcode')>('../../components/launch-barcode');

  let screen: ReactTestRenderer;
  let onClose: jest.Mock<() => void>;
  let back: (() => boolean | null | undefined) | undefined;
  let appState: ((s: 'active' | 'background') => void) | undefined;
  let readerChanged: ((on: boolean) => void) | undefined;

  async function open(reader = false) {
    onClose = jest.fn<() => void>();
    jest.spyOn(RN.AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(reader);
    jest.spyOn(RN.AccessibilityInfo, 'addEventListener').mockImplementation(((_: string, f: (on: boolean) => void) => ((readerChanged = f), { remove: () => (readerChanged = undefined) })) as never);
    jest.spyOn(RN.BackHandler, 'addEventListener').mockImplementation(((_: string, f: () => boolean) => ((back = f), { remove: () => (back = undefined) })) as never);
    jest.spyOn(RN.AppState, 'addEventListener').mockImplementation(((_: string, f: () => void) => ((appState = f), { remove: () => (appState = undefined) })) as never);
    await act(async () => {
      screen = create(React.createElement(LaunchBarcode, { barcode: tag, onClose }));
    });
  }
  const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
  const words = () => JSON.stringify(screen.toJSON());
  const button = (label: string): ReactTestInstance => screen.root.findAll((n) => String(n.props.label).startsWith(label) && typeof n.props.onPress === 'function')[0];

  beforeEach(() => void jest.useFakeTimers());
  afterEach(async () => {
    await act(async () => screen.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('stays up for ten seconds, then closes by itself', async () => {
    await open();
    expect(words()).toContain('Close (10)');
    await wait(9000);
    expect(words()).toContain('Close (1)');
    await wait(900);
    expect(onClose).not.toHaveBeenCalled();
    await wait(250);
    expect(onClose).toHaveBeenCalled();
  });

  it('closes early with a tap anywhere, with Close, or with the back button', async () => {
    await open();
    screen.root.findByProps({ testID: 'launch-barcode' }).props.onPress();
    button('Close').props.onPress();
    expect(back?.()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('is gone on the way back from another app once its time is up', async () => {
    await open();
    // Timers don't run while the app is in the background; only the clock does.
    jest.setSystemTime(Date.now() + 30_000);
    act(() => appState?.('background'));
    expect(onClose).not.toHaveBeenCalled();
    act(() => appState?.('active'));
    expect(onClose).toHaveBeenCalled();
  });

  it('waits to be closed when a screen reader is on, and Close can be reached', async () => {
    await open(true);
    await wait(60_000);
    expect(onClose).not.toHaveBeenCalled();
    expect(words()).not.toContain('Close (');
    // The part that takes a tap anywhere is not one big button that hides what is in it.
    expect(screen.root.findByProps({ testID: 'launch-barcode' }).props.accessible).toBe(false);
    button('Close').props.onPress();
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => readerChanged?.(false));
    await wait(250);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
