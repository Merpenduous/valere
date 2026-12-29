import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CardioChoice } from '@/components/cardio-choice';
import { Icon } from '@/components/icon';
import { Button } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { asButton, MAX_QUICK, pickedQuickButtons, type QuickButton, quickLabel, saveQuickButtons, START, TRACKS_RUNS, withButton } from '@/lib/quick-buttons';
import type { WorkoutSession } from '@/lib/types';

const openRun = () => router.push({ pathname: '/run', params: { open: '1' } });

/**
 * One or two cardio buttons on Today. A run opens the map; anything else opens
 * its numbers to fill in. Hold one down to swap it, add a second or take one off.
 */
export function QuickButtons({ sessions, runGoing }: { sessions: WorkoutSession[]; /** A run is part-way through, so there is always a way back to it. */ runGoing: boolean }) {
  const { userId } = useStore();
  const [picked, setPicked] = useState(() => pickedQuickButtons(userId));
  /** The button being changed. One past the last is a new one. */
  const [at, setAt] = useState<number | null>(null);
  // Renaming an activity somewhere else renames its button.
  useFocusEffect(useCallback(() => setPicked((was) => pickedQuickButtons(userId) ?? was), [userId]));

  const list = picked ?? START;
  const change = (next: QuickButton[]) => {
    setPicked(saveQuickButtons(userId, next));
    setAt(null);
  };
  const open = (b: QuickButton) => {
    if ('run' in b && TRACKS_RUNS) openRun();
    else router.push({ pathname: '/log-activity', params: { cardio: quickLabel(b) } });
  };
  const name = (b: QuickButton) => ('run' in b ? 'Run' : b.name);
  const resume = runGoing && TRACKS_RUNS;
  const two = list.length > 1;
  const other = at !== null ? list[at === 0 ? 1 : 0] : undefined;

  return (
    <View style={{ gap: space.sm }}>
      {resume && !list.some((b) => 'run' in b) ? <Button label="Resume your run" variant="outline" onPress={openRun} style={{ minHeight: 48 }} /> : null}
      <View style={styles.row}>
        {list.map((b, i) => {
          const run = 'run' in b && TRACKS_RUNS;
          const label = run && resume ? 'Resume your run' : quickLabel(b);
          return (
            <Pressable
              key={'run' in b ? 'run' : b.name}
              accessibilityRole="button"
              accessibilityLabel={run ? label : `Log ${label}`}
              accessibilityHint={`${run ? 'Shows where you are on a map, with your time, distance and pace. ' : ''}Hold to change this button.`}
              accessibilityActions={[{ name: 'longpress', label: 'Change this button' }]}
              onAccessibilityAction={() => setAt(i)}
              onPress={() => open(b)}
              onLongPress={() => setAt(i)}
              delayLongPress={350}
              style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]}>
              {run ? null : <Icon name="plus" color={colors.blue} size={18} />}
              <Text style={styles.label} numberOfLines={2}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {/* Only until it has been done once: holding a button down is not something anyone would guess. */}
      {picked ? null : (
        <Pressable accessibilityRole="button" onPress={() => setAt(0)} hitSlop={8} style={{ alignSelf: 'center' }}>
          <Text style={type.small}>Hold the button to change it or add another</Text>
        </Pressable>
      )}
      {at !== null ? (
        // The same panel when it turns from swapping to adding: a phone can't put one away and bring up another at once.
        <CardioChoice
          title={at < list.length ? `Swap ${name(list[at])} for` : 'Add a second button'}
          sessions={sessions}
          current={at < list.length ? name(list[at]) : undefined}
          without={other ? name(other) : undefined}
          onPick={(p) => change(withButton(list, at, asButton(p)))}
          onClose={() => setAt(null)}>
          {at >= list.length ? null : two ? (
            <Button label={`Take ${name(list[at])} off`} variant="outline" onPress={() => change(list.filter((_, i) => i !== at))} style={{ minHeight: 48 }} />
          ) : list.length < MAX_QUICK ? (
            <Button label="Add a second button" variant="outline" onPress={() => setAt(list.length)} style={{ minHeight: 48 }} />
          ) : null}
        </CardioChoice>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  // Side by side on the narrowest phone, a long name takes a second line.
  button: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.blue,
    backgroundColor: colors.card,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  label: { flexShrink: 1, fontSize: 16, fontWeight: '700', textAlign: 'center', color: colors.blue },
});
