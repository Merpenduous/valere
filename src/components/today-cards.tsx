import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, ErrorText } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type Nudge, nudgeTitle, rememberNudged } from '@/lib/nudges';
import { DAY_NAMES } from '@/lib/plan';
import { hasRun, runRoute } from '@/lib/run-plan';
import { comebackWords, type DayPage } from '@/lib/today';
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

type MissedProps = {
  day: PlanDay;
  /** Today has a workout of its own, so this one is a small offer under it. */
  compact: boolean;
  paused: boolean;
  /** Puts it on today. Without it, the workout starts at once. */
  onToday?: () => void;
  onSkip: () => void;
};

/** An earlier workout this week, still there to do. Its exercises are not listed until it is picked. */
export function MissedCard({ day, compact, paused, onToday, onSkip }: MissedProps) {
  return (
    <Card>
      <Text style={type.heading} accessibilityRole="header">
        {DAY_NAMES[day.dayOfWeek]}’s workout is still here.
      </Text>
      <Text style={type.small}>{compact ? movesLine(day) : 'Do it today if it suits you, or skip it. The rest of your week stays as it is.'}</Text>
      <Button
        label={paused ? 'Resume workout' : 'Do it today'}
        variant={paused ? 'primary' : 'outline'}
        icon={paused ? <Icon name="play" color="#FFFFFF" size={18} /> : undefined}
        accessibilityHint={onToday ? 'Puts it on today.' : `Starts ${DAY_NAMES[day.dayOfWeek]}’s workout now.`}
        onPress={() => (onToday && !paused ? onToday() : startDay(day))}
        style={styles.small}
      />
      {paused ? null : (
        <View style={styles.row}>
          <Button label="Do a short one" variant="outline" accessibilityHint="A shorter version of the same workout. Starts now." onPress={() => startDay(day, true)} style={styles.half} />
          <Button label="Skip it" variant="ghost" accessibilityHint="Puts this card away for the week. The workout stays on your Plans tab." onPress={onSkip} style={styles.half} />
        </View>
      )}
    </Card>
  );
}

type ComebackProps = {
  /** Today's workout, or the next one coming up. */
  day: PlanDay | null;
  freshWeek: boolean;
  paused: boolean;
  answers: OnboardingAnswers | null | undefined;
  /** Puts `day` on today. Left out when it is today's already, with its start button right under this card. */
  onToday?: () => void;
};

/** Shown after ten or more days without a workout. Warm, short, and one tap from training. */
export function ComebackCard({ day, freshWeek, paused, answers, onToday }: ComebackProps) {
  const lifts = !!day && day.exercises.length > 0;
  const { title, lines } = comebackWords(freshWeek, answers, lifts || !day);
  return (
    <Card highlight={!!onToday}>
      <Text style={type.title} accessibilityRole="header">
        {title}
      </Text>
      {lines.map((line) => (
        <Text key={line} style={type.body}>
          {line}
        </Text>
      ))}
      {onToday && day ? <Button label="Pick it up today" accessibilityHint={`Puts ${day.title} on today.`} onPress={onToday} style={{ marginTop: space.sm }} /> : null}
      {day && lifts && !paused ? (
        <Button label="Do a short one" variant="outline" accessibilityHint="A shorter version of the same workout. Starts now." onPress={() => startDay(day, true)} />
      ) : null}
    </Card>
  );
}

type RestProps = {
  /** A workout of another day that was done today. */
  did: PlanDay | null;
  /** Something was logged on the spot today, so nobody needs telling to go for a walk. */
  active?: boolean;
  /** Tomorrow, when it has a workout, from the plan or added here. */
  tomorrow: DayPage | null;
  /** What one tap adds for tomorrow, when it has none. */
  next: PlanDay | null;
  onAdd: (day: PlanDay) => void;
  onSee: () => void;
  /** Takes the added one off again. */
  onUndo: () => void;
  /** Another card on the screen has the main button. */
  quiet?: boolean;
};

/** A day with nothing on it: no workout, and one question. One tap says yes, and it can be taken back. */
export function NothingTodayCard({ did, active, tomorrow, next, onAdd, onSee, onUndo, quiet }: RestProps) {
  const added = tomorrow?.extra === true;
  return (
    <Card>
      <Text style={type.title}>{did ? 'Nice work today' : 'Nothing planned today'}</Text>
      {did ? <Text style={type.body}>You did {DAY_NAMES[did.dayOfWeek]}’s workout.</Text> : tomorrow || active ? null : <Text style={type.body}>Rest, stretch, or go for a walk.</Text>}
      {tomorrow?.day ? (
        <>
          <Text style={type.body} accessibilityLiveRegion="polite">
            {added ? `${tomorrow.day.title} is on for tomorrow. Your weekly plan stays as it is.` : `Tomorrow is ${tomorrow.day.title}.`}
          </Text>
          <View style={styles.row}>
            <Button label="See it" variant="outline" accessibilityHint="Shows tomorrow’s workout." onPress={onSee} style={styles.half} />
            {added ? <Button label="Undo" variant="ghost" accessibilityHint="Takes it off tomorrow." onPress={onUndo} style={styles.half} /> : null}
          </View>
        </>
      ) : next ? (
        <>
          <Button
            label="Are you working out tomorrow?"
            variant={quiet ? 'outline' : 'primary'}
            accessibilityHint={`Adds ${next.title} for tomorrow only.`}
            onPress={() => onAdd(next)}
            style={{ marginTop: space.xs }}
          />
          <Text style={[type.small, { textAlign: 'center' }]}>Tap to add {next.title} for tomorrow only.</Text>
        </>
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
      {left.length ? null : <Text style={type.small}>You’ve nudged them today. They’ll see it when they open Valentior.</Text>}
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
