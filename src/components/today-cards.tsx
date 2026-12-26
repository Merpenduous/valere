import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, ErrorText } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type Nudge, nudgeTitle, rememberNudged } from '@/lib/nudges';
import { DAY_NAMES } from '@/lib/plan';
import { hasRun, runRoute } from '@/lib/run-plan';
import { comebackWords } from '@/lib/today';
import type { OnboardingAnswers, PlanDay } from '@/lib/types';

/** Start a day: its workout, or its run when a run is all there is. `short` opens the short version of the lifts. */
export function startDay(day: PlanDay, short = false) {
  if (!day.exercises.length && hasRun(day)) router.push(runRoute(day.id));
  else router.push({ pathname: '/workout', params: short ? { day: day.id, short: '1' } : { day: day.id } });
}

/** "Goblet squat, Dumbbell bench press and 3 more". */
function movesLine(day: PlanDay): string {
  const names = day.exercises.map((e) => e.name);
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/** An earlier workout this week, still there to do. */
export function MissedCard({ day, compact, paused, onSkip }: { day: PlanDay; compact: boolean; paused: boolean; onSkip: () => void }) {
  return (
    <Card highlight={!compact}>
      <Text style={type.heading} accessibilityRole="header">
        {DAY_NAMES[day.dayOfWeek]}’s workout is still here.
      </Text>
      <Text style={type.small}>
        {day.title} · {movesLine(day)}
      </Text>
      {compact ? null : <Text style={type.body}>Do it today if it suits you, or skip it. The rest of your week stays as it is.</Text>}
      <Button
        label={paused ? 'Resume workout' : 'Do it today'}
        variant={compact && !paused ? 'outline' : 'primary'}
        icon={<Icon name="play" color={compact && !paused ? colors.blue : '#FFFFFF'} size={18} />}
        accessibilityHint={`Starts ${DAY_NAMES[day.dayOfWeek]}’s workout now.`}
        onPress={() => startDay(day)}
        style={compact ? styles.small : { marginTop: space.sm }}
      />
      {paused ? null : (
        <View style={styles.row}>
          <Button label="Do a short one" variant="outline" accessibilityHint="A shorter version of the same workout." onPress={() => startDay(day, true)} style={styles.half} />
          <Button label="Skip it" variant="ghost" accessibilityHint="Puts this card away for the week. The workout stays on your Plan tab." onPress={onSkip} style={styles.half} />
        </View>
      )}
    </Card>
  );
}

/** Shown after ten or more days without a workout. Warm, short, and one tap from training. */
export function ComebackCard({ day, early, freshWeek, paused, answers }: { day: PlanDay; early: boolean; freshWeek: boolean; paused: boolean; answers: OnboardingAnswers | null | undefined }) {
  const lifts = day.exercises.length > 0;
  const { title, lines } = comebackWords(freshWeek, answers, lifts);
  const what = lifts || !hasRun(day) ? 'workout' : 'run';
  return (
    <Card highlight>
      <Text style={type.title} accessibilityRole="header">
        {title}
      </Text>
      {lines.map((line) => (
        <Text key={line} style={type.body}>
          {line}
        </Text>
      ))}
      <Button
        label={paused ? `Resume ${what}` : early ? 'Start it today' : `Start ${what}`}
        icon={<Icon name="play" color="#FFFFFF" size={18} />}
        accessibilityHint={`${DAY_NAMES[day.dayOfWeek]}: ${day.title}.`}
        onPress={() => startDay(day)}
        style={{ marginTop: space.sm }}
      />
      {lifts && !paused ? (
        <Button label="Do a short one" variant="outline" accessibilityHint="A shorter version of the same workout." onPress={() => startDay(day, true)} />
      ) : null}
    </Card>
  );
}

/** The way in to the first-day guide, until a first workout is finished. */
export function FirstDayCard() {
  return (
    <Card>
      <Text style={type.heading} accessibilityRole="header">
        First time? Here’s what to expect
      </Text>
      <Text style={type.body}>What to bring, how to warm up, and what is normal to feel. Two minutes to read.</Text>
      <Button label="Read the first-day guide" variant="outline" onPress={() => router.push('/first-day')} style={styles.small} />
    </Card>
  );
}

type NudgeCardProps = {
  nudges: Nudge[];
  /** The workout Today is leading with. */
  day: PlanDay | null;
  /** Everyone nudged from this phone today. */
  sent: string[];
  onSent: (sent: string[]) => void;
  onDismiss: () => void;
};

/** Someone in a group sent a nudge. */
export function NudgeCard({ nudges, day, sent, onSent, onDismiss }: NudgeCardProps) {
  const store = useStore();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = nudges.filter((n) => !sent.includes(n.from));

  async function sendBack() {
    setSending(true);
    setError(null);
    const results = await Promise.allSettled(left.map((n) => store.nudge(n.groupId, n.from)));
    left.forEach((n, i) => {
      if (results[i].status === 'fulfilled') onSent(rememberNudged(store.userId, n.from, new Date()));
    });
    if (results.some((r) => r.status === 'rejected')) setError('Could not send that. Try again.');
    setSending(false);
  }

  return (
    <Card>
      <Text style={type.heading} accessibilityRole="header">
        {nudgeTitle(nudges)}
      </Text>
      {left.length ? null : <Text style={type.small}>You’ve nudged them today. They’ll see it when they open Valere.</Text>}
      <View style={styles.row}>
        {day ? (
          <Button label={day.exercises.length || !hasRun(day) ? 'Start workout' : 'Start run'} variant="outline" onPress={() => startDay(day)} style={styles.half} />
        ) : null}
        {left.length ? <Button label="Send one back" variant="outline" loading={sending} onPress={sendBack} style={styles.half} /> : null}
        <Button label="Dismiss" variant="ghost" accessibilityHint="Puts this nudge away." onPress={onDismiss} style={styles.half} />
      </View>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  small: { minHeight: 48 },
  // Side by side when there is room, one under the other on a narrow phone or with large text.
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  half: { flexGrow: 1, minHeight: 48, paddingHorizontal: space.md },
});
