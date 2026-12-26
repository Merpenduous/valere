import { useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, Vibration, View } from 'react-native';

import { Button } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { buzzDue, type Rest, restGone, restLeft, workoutSeconds } from '@/lib/rest-timer';
import { clockText } from '@/lib/run-timer';

/** A buzz when the rest is up. Never worth failing a workout over, so anything that goes wrong is ignored. */
function buzz() {
  try {
    Vibration.vibrate(Platform.OS === 'android' ? [0, 350, 150, 350] : 400);
  } catch {
    // No vibration on this device, or not allowed: the bar still shows the rest is over.
  }
}

/** Calls `tick` with the time now: a few times a second, and at once when the app comes back to the front. */
function everyTick(tick: (now: number) => void): () => void {
  const timer = setInterval(() => tick(Date.now()), 250);
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') tick(Date.now());
  });
  return () => {
    clearInterval(timer);
    sub.remove();
  };
}

/**
 * The rest countdown, in the footer so it is always in view. Give it the
 * rest's `startedAt` as its key, so each rest gets a fresh bar.
 */
export function RestBar({ rest, onMore, onDone }: { rest: Rest; onMore(): void; onDone(): void }) {
  const [now, setNow] = useState(rest.startedAt);
  useEffect(() => {
    let buzzed = false;
    return everyTick((t) => {
      setNow(t);
      if (buzzed || t < rest.endsAt) return;
      buzzed = true;
      if (buzzDue(rest, t)) buzz();
    });
  }, [rest]);

  const gone = restGone(rest, now);
  useEffect(() => {
    if (gone) onDone();
  }, [gone, onDone]);

  const left = restLeft(rest, now);
  return (
    <View style={[styles.bar, left === 0 && styles.over]}>
      {/* Only the end is read out: a countdown read every second would drown out everything else. */}
      <View style={styles.words} accessibilityLiveRegion={left === 0 ? 'polite' : 'none'}>
        <Text style={[type.label, { color: colors.ink }]}>{left > 0 ? 'REST' : 'REST IS UP'}</Text>
        <Text style={left > 0 ? styles.time : [type.body, styles.ready]} accessibilityLabel={left > 0 ? `${clockText(left)} of rest left` : undefined}>
          {left > 0 ? clockText(left) : 'Go when you’re ready.'}
        </Text>
      </View>
      <Button label="+30 s" accessibilityHint="Rest for 30 seconds more." variant="outline" onPress={onMore} style={styles.button} />
      <Button label={left > 0 ? 'Skip' : 'OK'} accessibilityHint="Closes the rest timer." variant="ghost" onPress={onDone} style={styles.button} />
    </View>
  );
}

/** Time spent on the workout, from the clock. `before` is what an earlier sitting already had. */
export function WorkoutClock({ before, openedAt }: { before: number; openedAt: number }) {
  const [now, setNow] = useState(openedAt);
  useEffect(() => everyTick(setNow), []);
  return <Text>{clockText(workoutSeconds(before, openedAt, now))}</Text>;
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFF1E8',
    borderWidth: 2,
    borderColor: colors.orange,
    borderRadius: radius.lg,
    paddingVertical: 6,
    paddingLeft: space.md,
    paddingRight: 6,
  },
  over: { backgroundColor: colors.greenSoft, borderColor: colors.green },
  words: { flex: 1, minWidth: 0 },
  time: { fontSize: 24, lineHeight: 28, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  ready: { fontWeight: '600' },
  button: { minHeight: 44, paddingHorizontal: 10 },
});
