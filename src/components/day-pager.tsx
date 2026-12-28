import { type ReactNode, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { Icon } from '@/components/icon';
import { colors, type } from '@/constants/theme';

/** How far a swipe has to go, or how fast, to turn the page. */
const FAR = 60;
const FAST = 500;

type Props = {
  /** The name of each page, for the heading and for screen readers. */
  names: string[];
  /** Said over the page on the screen, when it is not just the name. */
  title?: string;
  index: number;
  onIndex(next: number): void;
  /** Drawn above the pages and part of the swipe, but it stays put. */
  above?: ReactNode;
  /** The same, under them. */
  below?: ReactNode;
  children: ReactNode;
};

/**
 * One page at a time, turned by a swipe or by the arrows. Only the page on the
 * screen is drawn, so each is as tall as it needs to be. Up and down still
 * scrolls the screen it is on.
 */
export function DayPager({ names, title, index, onIndex, above, below, children }: Props) {
  const { width, height } = useWindowDimensions();
  const [x] = useState(() => new Animated.Value(0));
  const still = useRef(false);
  const shown = useRef(index);
  const last = names.length - 1;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(
      (on) => {
        still.current = on;
      },
      () => undefined,
    );
  }, []);

  // The new page comes in from the side it was on, however it was asked for.
  useEffect(() => {
    if (shown.current === index) return;
    const from = index > shown.current ? 1 : -1;
    shown.current = index;
    if (still.current) {
      x.setValue(0);
      return;
    }
    x.setValue(from * width * 0.5);
    Animated.timing(x, { toValue: 0, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [index, width, x]);

  const pan = usePanGesture({
    disableReanimated: true,
    maxPointers: 1,
    activeOffsetX: [-16, 16],
    failOffsetY: [-14, 14],
    onUpdate: (e) => {
      const end = (e.translationX > 0 && index === 0) || (e.translationX < 0 && index >= last);
      x.setValue(e.translationX * (end ? 0.2 : 0.8));
    },
    onDeactivate: (e) => {
      const turn = e.canceled ? 0 : e.translationX <= -FAR || e.velocityX <= -FAST ? 1 : e.translationX >= FAR || e.velocityX >= FAST ? -1 : 0;
      const next = Math.max(0, Math.min(last, index + turn));
      if (next !== index) onIndex(next);
      else Animated.timing(x, { toValue: 0, duration: 150, useNativeDriver: true }).start();
    },
  });

  const arrow = (to: number, name: 'left' | 'right') => {
    const there = to >= 0 && to <= last;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={there ? `Go to ${names[to]}` : undefined}
        disabled={!there}
        accessibilityElementsHidden={!there}
        importantForAccessibility={there ? 'auto' : 'no-hide-descendants'}
        onPress={() => onIndex(to)}
        style={({ pressed }) => [styles.arrow, !there && { opacity: 0 }, pressed && { opacity: 0.6 }]}>
        <Icon name={name} color={colors.blue} size={20} />
      </Pressable>
    );
  };

  return (
    <GestureDetector gesture={pan} touchAction="pan-y">
      {/* At least about a screen tall, so a swipe under a short page counts too. */}
      <View style={[styles.area, { minHeight: height * 0.72 }]}>
        {above}
        {names.length > 1 ? (
          <View style={styles.head}>
            {arrow(index - 1, 'left')}
            <View style={styles.name}>
              <Text style={[type.heading, { textAlign: 'center' }]} accessibilityRole="header" accessibilityLiveRegion="polite">
                {title ?? names[index]}
              </Text>
              <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {names.map((n, i) => (
                  <View key={n} style={[styles.dot, i === index && styles.dotOn]} />
                ))}
              </View>
            </View>
            {arrow(index + 1, 'right')}
          </View>
        ) : null}
        <Animated.View style={[styles.page, { transform: [{ translateX: x }] }]}>{children}</Animated.View>
        {below}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  area: { gap: 16 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  name: { flex: 1, minWidth: 0, alignItems: 'center', gap: 6 },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.disabled },
  dotOn: { backgroundColor: colors.blue, width: 18 },
  page: { gap: 16 },
});
