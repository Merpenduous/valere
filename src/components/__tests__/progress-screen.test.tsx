// The Progress screens themselves, on a made-up history: moving between the
// pages, choosing how far back, reading a chart by tapping it and by screen
// reader, and what someone sees with little or nothing logged.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { ComponentType } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import type { BioData } from '@/lib/biometrics';
import { saveProgressPick } from '@/lib/progress-pick';
import type { SleepEntry } from '@/lib/sleep';
import { SAMPLE_PLAN, sampleHistory } from '@/lib/testing/progress-sample';
import type { WorkoutSession } from '@/lib/types';

import OneExercise from '../../app/one-exercise';
import ProgressScreen from '../../app/(tabs)/progress';

const NOW = new Date(2026, 11, 29, 14, 30);
jest.useFakeTimers({ now: NOW.getTime(), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask', 'performance'] });

const mockState: { store: unknown; body: BioData | null; sleep: SleepEntry[]; id?: string } = { store: null, body: null, sleep: [] };
const mockRouter = { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), setParams: jest.fn(), canGoBack: () => true };
jest.mock('@/lib/local-storage', () => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k), clear: () => kept.clear() },
  });
  return {};
});
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return { get router() { return mockRouter; }, useLocalSearchParams: () => ({ id: mockState.id }), useFocusEffect: (f: () => void) => useEffect(f, [f]) };
});
jest.mock('@/lib/auth', () => ({ useStore: () => mockState.store }));
jest.mock('@/lib/biometrics-store', () => ({
  bioStoreFor: () => ({
    load: async () => {
      if (!mockState.body) throw new Error('offline');
      return mockState.body;
    },
  }),
}));
jest.mock('@/lib/sleep-store', () => ({ listSleep: async () => mockState.sleep }));
jest.mock('@/lib/store', () => ({ MAX_SESSIONS: 200 }));
jest.mock('@/components/icon', () => ({ Icon: () => null }));
jest.mock('@/components/feedback-button', () => ({ FeedbackButton: () => null }));
jest.mock('@/components/you-button', () => ({ YouButton: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'View' }));
// Gestures are handed over as they were set up, so a tap can be made by calling it.
jest.mock('react-native-gesture-handler', () => {
  const same = (g: unknown) => g;
  return { GestureDetector: 'GestureDetector', useTapGesture: same, usePanGesture: same, usePinchGesture: same, useSimultaneousGestures: (...all: unknown[]) => all };
});

const NO_BODY: BioData = { v: 1, entries: [], custom: [] };
const sample = sampleHistory(NOW);
function given(sessions: WorkoutSession[], body: BioData | null = NO_BODY, sleep: SleepEntry[] = [], birthYear: number | null = 1985) {
  Object.assign(mockState, { body, sleep, store: { userId: 'me', social: false, listSessions: async () => sessions, getPlan: async () => SAMPLE_PLAN, getProfile: async () => ({ id: 'me', displayName: 'Sam', answers: { birthYear } }) } });
}

const host = (n: ReactTestInstance) => typeof n.type === 'string';
const words = (r: ReactTestRenderer) =>
  r.root
    .findAll((n) => host(n) && String(n.type) === 'Text')
    .map((n) => n.findAll((x) => x === n || host(x)).flatMap((x) => x.children.filter((c): c is string => typeof c === 'string')).join(''))
    .join('\n');
async function open(Page: ComponentType): Promise<ReactTestRenderer> {
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(<Page />);
  });
  await sized(r);
  return r;
}
/** Tells everything how wide it is, the way a phone does. */
async function sized(r: ReactTestRenderer) {
  for (let i = 0; i < 2; i++) {
    await act(async () => {
      for (const n of r.root.findAll((x) => host(x) && typeof x.props.onLayout === 'function')) n.props.onLayout({ persist() {}, nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 100 } } });
    });
  }
}
async function press(r: ReactTestRenderer, label: RegExp) {
  const [target] = r.root.findAll((n) => typeof n.props.onPress === 'function' && label.test(String(n.props.accessibilityLabel ?? n.props.label ?? '')));
  if (!target) throw new Error(`Nothing to press called ${label}`);
  await act(async () => target.props.onPress());
  await sized(r);
}
const chart = (r: ReactTestRenderer, label: RegExp) => r.root.findAll((n) => host(n) && n.props.accessibilityRole === 'adjustable' && label.test(n.props.accessibilityLabel))[0];
const gestureOf = (r: ReactTestRenderer, label: RegExp) =>
  r.root.findAll((n) => String(n.type) === 'GestureDetector' && n.findAll((x) => host(x) && label.test(String(x.props.accessibilityLabel ?? ''))).length > 0)[0].props.gesture;

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  mockState.id = undefined;
});

describe('Progress', () => {
  it('opens on the overview, with each number and its chart', async () => {
    given(sample.sessions, sample.body, sample.sleep);
    const r = await open(ProgressScreen);
    const text = words(r);
    for (const w of ['Oct 5 to Dec 29, 2026', 'Workouts', 'Sets', 'Cardio', 'Personal bests', 'Weight', 'Sleep a night', 'Workouts each week', 'Your days']) expect(text).toContain(w);
    expect(text).toMatch(/The dashed line is your plan now, 3 a week\. \d+ of the 12 full weeks reached it\./);
    expect(chart(r, /^Workouts each week/).props.accessibilityLabel).toContain('Your plan has 3 a week.');
  });

  it('reads a column when it is tapped, and lets go of it on a second tap', async () => {
    given(sample.sessions);
    const r = await open(ProgressScreen);
    const [tap] = gestureOf(r, /^Workouts each week/);
    await act(async () => tap.onActivate({ x: 1 }));
    expect(words(r)).toContain('Week of Oct 5');
    await act(async () => tap.onActivate({ x: 1 }));
    expect(words(r)).not.toContain('Week of Oct 5');
    // Past the last column is still the last column.
    await act(async () => tap.onActivate({ x: 5000 }));
    expect(words(r)).toContain('Week of Dec 28, so far');
  });

  it('steps through the columns with a screen reader', async () => {
    given(sample.sessions);
    const r = await open(ProgressScreen);
    const step = async (actionName: string) => {
      await act(async () => chart(r, /^Workouts each week/).props.onAccessibilityAction({ nativeEvent: { actionName } }));
      return chart(r, /^Workouts each week/).props.accessibilityValue.text as string;
    };
    expect(await step('increment')).toMatch(/^Week of Oct 5, /);
    expect(await step('increment')).toMatch(/^Week of Oct 12, /);
    expect(await step('decrement')).toMatch(/^Week of Oct 5, /);
    expect(await step('decrement')).toMatch(/^Week of Oct 5, /);
  });

  it('draws everything over the stretch that is chosen, and remembers it', async () => {
    given(sample.sessions, sample.body, sample.sleep);
    const r = await open(ProgressScreen);
    await press(r, /^the last year$/);
    expect(words(r)).toContain('Workouts each month');
    expect(words(r)).not.toContain('The dashed line is your plan');
    await act(async () => r.unmount());
    expect(words(await open(ProgressScreen))).toContain('Jan 1 to Dec 29, 2026');
  });

  it('shows lifting: sets or pounds, the muscles and what trained them, and each lift', async () => {
    given(sample.sessions);
    const r = await open(ProgressScreen);
    await press(r, /^Strength$/);
    expect(words(r)).toMatch(/\d+ sets/);
    await press(r, /^Pounds$/);
    expect(words(r)).toContain('Weight times reps, added up as you logged it.');
    expect(words(r)).not.toContain('Biceps curl\n24');
    await press(r, /^Arms: /);
    expect(words(r)).toMatch(/About \d a week/);
    await press(r, /^Goblet squat: /);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/one-exercise', params: { id: 'lift:goblet squat' } });
  });

  it('shows cardio by time or miles, and the kinds', async () => {
    given(sample.sessions);
    const r = await open(ProgressScreen);
    await press(r, /^Cardio$/);
    expect(words(r)).toContain('Family walk');
    await press(r, /^Miles$/);
    expect(words(r)).toMatch(/[\d.]+ mi\n/);
    await press(r, /^Running: /);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/one-exercise', params: { id: 'running' } });
  });

  it('shows weight, says which numbers are estimates, and sleep', async () => {
    given(sample.sessions, sample.body, sample.sleep);
    const r = await open(ProgressScreen);
    await press(r, /^Body and sleep$/);
    expect(words(r)).toMatch(/Down [\d.]+ lb over 3 months/);
    expect(words(r)).not.toContain('estimate');
    await press(r, /^Body fat$/);
    expect(words(r)).toContain('A home scale works this out, so it is an estimate.');
    expect(words(r)).toMatch(/\d+h \d+m a night/);
    expect(words(r)).toContain('When you slept');
  });

  it('pinches and drags the weight chart as before, inside the chosen stretch and beyond it', async () => {
    given(sample.sessions, sample.body, sample.sleep);
    const r = await open(ProgressScreen);
    await press(r, /^Body and sleep$/);
    const label = () => r.root.findAll((n) => host(n) && /^Body weight, /.test(String(n.props.accessibilityLabel ?? '')))[0].props.accessibilityLabel as string;
    expect(label()).toContain('Oct 5 to Dec 29, 2026, weekly averages');
    const [pinch] = gestureOf(r, /^Body weight, /);
    await act(async () => pinch.onUpdate({ scaleChange: 4, focalX: 260 }));
    expect(label()).not.toContain('weekly averages');
    const [, pan] = gestureOf(r, /^Body weight, /);
    const before = label();
    await act(async () => pan.onUpdate({ changeX: 5000 }));
    expect(label()).not.toBe(before);
    expect(label()).toContain('Mar 6 to Mar 27, 2026');
  });

  it('opens where the thing just logged shows, once', async () => {
    given(sample.sessions);
    saveProgressPick('me', 'cardio:other~family walk');
    const r = await open(ProgressScreen);
    expect(words(r)).toContain('Time each week');
    await act(async () => r.unmount());
    expect(words(await open(ProgressScreen))).toContain('Workouts each week');
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('goes on to the exercise when “See it over time” was tapped, once', async () => {
    given(sample.sessions);
    saveProgressPick('me', 'lift:goblet squat', true);
    await open(ProgressScreen);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/one-exercise', params: { id: 'lift:goblet squat' } });
    await open(ProgressScreen);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
  });

  it('has something sensible to say with little or nothing logged', async () => {
    given([]);
    expect(words(await open(ProgressScreen))).toContain('Nothing here yet');

    given([], sample.body);
    const weighed = await open(ProgressScreen);
    expect(words(weighed)).toContain('Weight');
    expect(words(weighed)).not.toContain('Workouts each week');
    await press(weighed, /^Strength$/);
    expect(words(weighed)).toContain('No lifting yet');
    await press(weighed, /^Cardio$/);
    expect(words(weighed)).toContain('No cardio yet');

    given(sample.sessions.filter((s) => s.sets.length).slice(-1));
    const one = await open(ProgressScreen);
    expect(words(one)).toContain('The first time you do something sets the mark.');
    // One day is not "1 of 86 days".
    expect(words(one)).not.toContain('Your days');
    await press(one, /^Body and sleep$/);
    expect(words(one)).toContain('No weigh-ins yet');
    expect(words(one)).toContain('No sleep saved yet');
  });

  it('says so when nothing is in the stretch but there is something before it', async () => {
    given(sample.sessions.slice(0, 20));
    const r = await open(ProgressScreen);
    await press(r, /^the last 4 weeks$/);
    await press(r, /^Strength$/);
    expect(words(r)).toMatch(/No lifting in the last 4 weeks/);
    expect(words(r)).toMatch(/Your last sets were on (Mar|Apr) \d+\. Choose a longer time/);
  });

  it('keeps the workouts when the body numbers can’t be read, and doesn’t call them missing', async () => {
    given(sample.sessions, null, sample.sleep);
    const r = await open(ProgressScreen);
    expect(words(r)).toContain('Workouts each week');
    await press(r, /^Body and sleep$/);
    expect(words(r)).toContain('Couldn’t load your body numbers');
    expect(words(r)).not.toContain('No weigh-ins yet');
  });
});

describe('one exercise', () => {
  it('draws the top weight, an estimate that says it is one, and the weight lifted', async () => {
    given(sample.sessions);
    mockState.id = 'lift:goblet squat';
    const r = await open(OneExercise);
    expect(words(r)).toContain('Goblet squat');
    expect(words(r)).toContain('best of each week');
    await press(r, /^Estimated max$/);
    expect(words(r)).toContain('An estimate of the most you could lift once');
    await press(r, /^Weight lifted$/);
    expect(words(r)).toContain('Weight times reps, added up for each workout');
  });

  it('shows a child no max, and someone with no age where to add it', async () => {
    mockState.id = 'lift:goblet squat';
    given(sample.sessions, NO_BODY, [], 2014);
    const child = await open(OneExercise);
    expect(words(child)).toContain('Weight lifted');
    expect(words(child)).not.toMatch(/estimated max/i);
    given(sample.sessions, NO_BODY, [], null);
    const unknown = await open(OneExercise);
    expect(words(unknown)).not.toMatch(/^Estimated max$/m);
    await press(unknown, /^Add your age for an estimated max$/);
    expect(mockRouter.push).toHaveBeenCalledWith('/about-you');
  });

  it('draws a pace with quicker higher up', async () => {
    given(sample.sessions);
    mockState.id = 'running';
    const r = await open(OneExercise);
    await press(r, /^Pace$/);
    expect(words(r)).toMatch(/\d:\d\d a mile quicker over 3 months/);
    const marks = r.root.findAll((n) => host(n) && String(n.type) === 'Text' && /^\d+:\d\d$/.test(n.children.join('')));
    const tops = marks.map((n) => ({ sec: n.children.join('').split(':').reduce((a, b) => a * 60 + Number(b), 0), top: Object.assign({}, ...n.props.style).top as number }));
    expect(tops.length).toBeGreaterThan(1);
    expect(tops[0].sec < tops[1].sec).toBe(tops[0].top < tops[1].top);
  });

  it('shows the numbers and no chart after a single time', async () => {
    given([{ ...sample.sessions[0] }]);
    mockState.id = 'lift:goblet squat';
    const r = await open(OneExercise);
    expect(words(r)).toContain('Log it again and a trend starts here.');
    expect(words(r)).not.toContain('Pinch to zoom');
  });
});
