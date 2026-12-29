import { type Href, router } from 'expo-router';
import { useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import type { BioData } from '@/lib/biometrics';
import { bioStoreFor } from '@/lib/biometrics-store';
import { lastNight, otherNumbers, sleepLine, weightLine } from '@/lib/body-today';
import { scaleLink } from '@/lib/scale-link';
import { recentNights, type SleepEntry, type SleepSuggestion } from '@/lib/sleep';
import { guessNights } from '@/lib/sleep-guess';
import { listSleep } from '@/lib/sleep-store';
import { exercisesOpened } from '@/lib/today-data';
import { useFocusData } from '@/lib/use-async';

/** Two rows of these on most phones. The rest are one tap away. */
const SHOWN = 6;
type Loaded = { now: Date; saved: SleepEntry | null; guess: SleepSuggestion | null; body: BioData | null; sleepFailed: boolean };
const NOTHING: BioData = { v: 1, entries: [], custom: [] };

/**
 * The top of Today: last night's sleep, the latest weigh-in, and any other
 * number that has been saved. Loaded on its own, so it never holds up the
 * workout under it, and one part failing never hides the other.
 */
export function TodayBody() {
  const store = useStore();
  const bio = useMemo(() => bioStoreFor(store), [store]);
  const looked = useRef(exercisesOpened());
  const last = useRef<Loaded | null>(null);
  const { data } = useFocusData(async (): Promise<Loaded> => {
    const now = new Date();
    const back = exercisesOpened() !== looked.current;
    looked.current = exercisesOpened();
    if (back && last.current?.now.toDateString() === now.toDateString()) return last.current;
    const [nights, body] = await Promise.all([listSleep(store, store.userId, 3).catch(() => null), bio.loadRecent().catch(() => null)]);
    const saved = lastNight(nights ?? [], now);
    const guess = saved || !nights ? null : ((await guessNights(recentNights(now.getTime(), 1)).catch(() => []))[0] ?? null);
    last.current = { now, saved, guess, body, sleepFailed: nights === null };
    return last.current;
  });

  const now = data?.now ?? new Date();
  const sleep = data?.sleepFailed ? { value: '–', sub: 'Could not load', state: 'none' as const } : data ? sleepLine(data.saved, data.guess) : null;
  const weight = !data ? null : data.body ? weightLine(data.body, now) : { value: '–', sub: 'Could not load', today: true, none: false };
  const others = otherNumbers(data?.body ?? NOTHING, now);
  const weighIn = scaleLink.available && weight !== null && data?.body != null && !weight.today;

  return (
    <Card>
      <View style={styles.pair}>
        <Box label="SLEEP" value={sleep?.value ?? ' '} sub={sleep?.sub ?? 'Loading'} link={sleep?.state === 'none' && !data?.sleepFailed} to="/sleep" hint="Opens Sleep." />
        <Box label="WEIGHT" value={weight?.value ?? ' '} sub={weight?.sub ?? 'Loading'} link={weight?.none ?? false} to="/biometrics" hint="Opens Body and health." />
      </View>
      {weighIn ? (
        <Button label="Weigh in" variant="outline" accessibilityHint="Reads your scale." onPress={() => router.push('/scale')} style={styles.weigh} />
      ) : null}
      {others.length ? (
        <View style={styles.grid}>
          {others.slice(0, SHOWN).map((n) => (
            <View key={n.key} style={styles.number} accessible accessibilityLabel={`${n.name}: ${n.value}, ${n.when}`}>
              <Text style={styles.numberLabel} numberOfLines={1}>
                {n.label}
              </Text>
              <Text style={styles.numberValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                {n.value}
              </Text>
              {n.today ? null : (
                <Text style={styles.numberLabel} numberOfLines={1}>
                  {n.when}
                </Text>
              )}
            </View>
          ))}
        </View>
      ) : null}
      {others.length > SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => router.push('/biometrics')} style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}>
          <Text style={styles.link}>See {others.length - SHOWN} more</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

function Box({ label, value, sub, link, to, hint }: { label: string; value: string; sub: string; link: boolean; to: Href; hint: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label === 'SLEEP' ? 'Sleep' : 'Weight'}: ${value}. ${sub}`}
      accessibilityHint={hint}
      onPress={() => router.push(to)}
      style={({ pressed }) => [styles.box, pressed && { opacity: 0.7 }]}>
      <Text style={type.label}>{label}</Text>
      <Text style={[styles.value, link && { color: colors.blue }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      <Text style={type.small}>{sub}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: space.sm },
  box: { flex: 1, minWidth: 0, gap: 2, padding: space.md, borderRadius: radius.md, backgroundColor: colors.bg },
  value: { fontSize: 24, lineHeight: 30, fontWeight: '700', color: colors.ink },
  weigh: { minHeight: 44 },
  // Three to a row, or two on a narrow phone or with large text.
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm, rowGap: space.md, paddingHorizontal: space.xs, paddingTop: space.xs },
  number: { flexBasis: '30%', flexGrow: 1, minWidth: 72 },
  numberLabel: { fontSize: 12, lineHeight: 16, color: colors.muted },
  numberValue: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.ink },
  more: { minHeight: 44, marginBottom: -space.sm, justifyContent: 'center', alignItems: 'center' },
  link: { fontSize: 13, lineHeight: 18, color: colors.blue, fontWeight: '700' },
});
