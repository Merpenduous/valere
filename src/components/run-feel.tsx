import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Card, Chip } from '@/components/ui';
import { EFFORTS } from '@/components/workout-logger';
import { colors, radius, space, type } from '@/constants/theme';
import { RUN_NOTES_MAX } from '@/lib/run';
import type { Effort } from '@/lib/types';

// The effort words are the strength logger's. Only the line under each is about running.
const RUN_EFFORT_DESC: Record<Effort, string> = {
  easy: 'Could chat',
  right: 'In control',
  hard: 'Dug deep',
};

/** The counter appears once the notes are within this many characters of the limit. */
const COUNTER_FROM = RUN_NOTES_MAX - 100;

type Props = {
  effort: Effort | null;
  notes: string;
  onEffort(effort: Effort | null): void;
  onNotes(notes: string): void;
  /** Heading for the card, e.g. the kind of run when editing a logged one. */
  title?: string;
};

/** How a run felt and any notes on it. Used when logging a run and when editing a logged one. */
export function RunFeel({ effort, notes, onEffort, onNotes, title }: Props) {
  return (
    <Card>
      {title ? <Text style={type.label}>{title.toUpperCase()}</Text> : null}
      <Text style={type.heading}>How did the run feel?</Text>
      <View style={styles.efforts}>
        {EFFORTS.map((e) => (
          <Chip
            key={e.id}
            label={e.label}
            description={RUN_EFFORT_DESC[e.id]}
            selected={effort === e.id}
            // Tapping the chosen one again clears it.
            onPress={() => onEffort(effort === e.id ? null : e.id)}
            style={styles.effort}
          />
        ))}
      </View>
      <Text style={type.small}>Val uses this to decide whether next week’s runs move on.</Text>

      <Text style={[type.heading, { marginTop: space.sm }]}>Notes</Text>
      <TextInput
        style={styles.notes}
        value={notes}
        onChangeText={(t) => onNotes(t.slice(0, RUN_NOTES_MAX))}
        maxLength={RUN_NOTES_MAX}
        multiline
        placeholder="Anything worth remembering: the route, the weather, how your legs felt."
        placeholderTextColor={colors.placeholder}
        accessibilityLabel="Notes on this run"
      />
      {notes.length >= COUNTER_FROM ? (
        <Text style={[type.small, styles.counter, notes.length >= RUN_NOTES_MAX && { color: colors.crest }]} accessibilityLiveRegion="polite">
          {notes.length} of {RUN_NOTES_MAX}
        </Text>
      ) : null}
      <Text style={type.small}>Groups you share full workouts with can see your runs and these notes.</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  efforts: { flexDirection: 'row', gap: space.sm },
  // minWidth 0 lets three chips share a narrow phone evenly.
  effort: { flex: 1, minWidth: 0, alignItems: 'center' },
  notes: {
    minHeight: 88,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  counter: { alignSelf: 'flex-end' },
});
