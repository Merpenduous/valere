import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Button, Card } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import { warmUpLine } from '@/lib/first-day';
import { DAY_NAMES } from '@/lib/plan';
import { type DayParts, hasRun, runIndex, runRoute, runRowLabel } from '@/lib/run-plan';
import { runLabel } from '@/lib/run-program';
import type { Equipment, PlanDay } from '@/lib/types';

type DayCardProps = {
  day: PlanDay;
  /** Every part of the day is done this week. */
  done: boolean;
  /** The lifts and the run, ticked off separately. */
  parts: DayParts;
  paused: boolean;
  /** A run for this day is on the timer, left part-way through. */
  runPaused: boolean;
  early?: boolean;
  /** A card above already has this day's start button. */
  startAbove?: boolean;
  /** Not the main card on the screen, so it isn't outlined. */
  quiet?: boolean;
  equipment?: Equipment | null;
};

/**
 * A day's workout, ready to start: what to do and one start button. Cues,
 * starting weights and the how-to guides open on a tap, one row at a time or
 * all together, so the first look is short.
 */
export function DayCard({ day, done, parts, paused, runPaused, early, startAbove, quiet, equipment }: DayCardProps) {
  const store = useStore();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string[]>([]);
  const withRun = hasRun(day);
  const lifts = day.exercises.length > 0;
  const liftsDone = withRun ? parts.lifts === true : done;
  // Logged but stopped well short: not done, not missing, and still there to do.
  const runStarted = withRun && parts.runStatus === 'started';
  const partDone = !withRun || done ? '' : parts.lifts ? ' · LIFTS DONE' : parts.run ? ' · RUN DONE' : runStarted ? ' · RUN STARTED' : '';
  const warmUp = liftsDone ? null : warmUpLine(day, equipment);
  // The run is the main button only on a day that is nothing but a run.
  const mainIsRun = withRun && !lifts;
  const isOpen = (key: string) => all || open.includes(key);
  const toggle = (key: string) => {
    if (all) {
      // Everything was open: this one closes and the rest stay as they are.
      setAll(false);
      setOpen(rowKeys(day).filter((k) => k !== key));
    } else setOpen(open.includes(key) ? open.filter((k) => k !== key) : [...open, key]);
  };
  const allOpen = rowKeys(day).every(isOpen);

  return (
    <Card highlight={!done && !quiet}>
      <Text style={[type.label, { color: colors.blue }]}>
        {DAY_NAMES[day.dayOfWeek].toUpperCase()}
        {done ? ' · DONE' : partDone}
      </Text>
      <Text style={type.title}>{day.title}</Text>
      {warmUp ? <Text style={type.small}>{warmUp}</Text> : null}
      {day.exercises.map((e, i) => {
        const amount = `${e.sets} × ${e.reps}${e.timed ? ' s' : ''}`;
        return (
          <Row
            key={`${i}-${e.name}`}
            name={e.name}
            right={amount}
            spoken={`${e.name}, ${e.sets} ${e.sets === 1 ? 'set' : 'sets'} of ${e.reps}${e.timed ? ' seconds' : ''}`}
            open={isOpen(`lift-${i}`)}
            onToggle={() => toggle(`lift-${i}`)}>
            <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : `Start: ${e.startWeightLb} lb`}</Text>
            {e.cue ? <Text style={[type.small, { fontStyle: 'italic' }]}>{e.cue}</Text> : null}
            <HowToLink name={e.name} cue={e.cue} />
          </Row>
        );
      })}
      {(day.cardio ?? []).map((c, i) => {
        // Each run on the day has its own tick (a day has two only when two were done on it).
        const tick = c.run ? (parts.runs[runIndex(day, i)] ?? 'open') : null;
        const name = c.run ? runLabel(c.run) : c.name;
        const right = c.run ? (tick === 'done' ? 'RUN · DONE' : tick === 'started' ? 'RUN · STARTED' : 'RUN') : 'CARDIO';
        const sub = c.run ? runRowLabel(c) : planCardioLabel(c);
        return (
          <Row
            key={`cardio-${i}`}
            name={name}
            sub={sub}
            note={tick === 'started' ? 'You logged part of this run, and that counts for something. It is still here if you want another go.' : null}
            right={right}
            rightColor={tick === 'done' ? colors.green : undefined}
            spoken={`${name}, ${sub}${tick === 'done' ? ', done' : tick === 'started' ? ', started' : ''}`}
            open={isOpen(`cardio-${i}`)}
            onToggle={() => toggle(`cardio-${i}`)}>
            {c.cue ? <Text style={[type.small, { fontStyle: 'italic' }]}>{c.cue}</Text> : null}
            <HowToLink machine={c.machine} name={c.name} cue={c.cue} />
          </Row>
        );
      })}
      <Button
        label={allOpen ? 'Hide details' : 'Show details'}
        variant="ghost"
        accessibilityHint={allOpen ? 'Hides the cues, starting weights and how-to guides.' : 'Shows a cue, the starting weight and a how-to guide for each move.'}
        onPress={() => {
          setAll(!allOpen);
          setOpen([]);
        }}
        style={styles.quiet}
      />

      {!mainIsRun && !startAbove ? (
        <Button
          label={paused ? 'Resume workout' : liftsDone ? 'Do it again' : early ? 'Start it today' : 'Start workout'}
          icon={<Icon name="play" color={early && !paused ? colors.blue : '#FFFFFF'} size={18} />}
          variant={early && !paused ? 'outline' : 'primary'}
          onPress={() => router.push({ pathname: '/workout', params: { day: day.id } })}
        />
      ) : null}
      {withRun && !(mainIsRun && startAbove) ? (
        <Button
          label={runPaused ? 'Resume run' : parts.run ? 'Run it again' : runStarted ? 'Have another go' : early && !lifts ? 'Run it today' : 'Start run'}
          icon={<Icon name="play" color={lifts || early ? colors.blue : '#FFFFFF'} size={18} />}
          variant={lifts || early ? 'outline' : 'primary'}
          accessibilityHint={lifts ? 'Do the run on its own. It is also offered after your lifts.' : 'Start the guided run, or log one you already did.'}
          onPress={() => router.push(runRoute(day.id))}
        />
      ) : null}
      {store.social && !mainIsRun ? (
        <Button
          label="Start with partners"
          variant="ghost"
          accessibilityHint="Log everyone’s sets on this phone, and choose who does each exercise."
          onPress={() => router.push({ pathname: '/group-log', params: { day: day.id } })}
          style={styles.quiet}
        />
      ) : null}
    </Card>
  );
}

function rowKeys(day: PlanDay): string[] {
  return [...day.exercises.map((_, i) => `lift-${i}`), ...(day.cardio ?? []).map((_, i) => `cardio-${i}`)];
}

/** One move or run: its name and how much, with the rest a tap away. */
function Row({
  name,
  sub,
  note,
  right,
  rightColor,
  spoken,
  open,
  onToggle,
  children,
}: {
  name: string;
  sub?: string;
  note?: string | null;
  right: string;
  rightColor?: string;
  spoken: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.exRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? 'Hides the details.' : 'Shows how to do it.'}
        onPress={onToggle}
        style={({ pressed }) => [styles.rowHead, pressed && { opacity: 0.6 }]}>
        <View style={styles.rowText}>
          <Text style={[type.body, { fontWeight: '600' }]}>{name}</Text>
          {sub ? <Text style={type.small}>{sub}</Text> : null}
        </View>
        <Text style={[type.small, { fontWeight: '700' }, rightColor ? { color: rightColor } : null]}>{right}</Text>
      </Pressable>
      {note ? <Text style={type.small}>{note}</Text> : null}
      {open ? <View style={styles.details}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  exRow: { borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 2 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44, paddingVertical: 4 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  details: { gap: 4, paddingBottom: space.sm },
  quiet: { minHeight: 44 },
});
