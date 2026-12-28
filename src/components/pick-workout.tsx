import { StyleSheet, Text } from 'react-native';

import { Sheet } from '@/components/sheet';
import { Button, Chip } from '@/components/ui';
import { type } from '@/constants/theme';
import type { Choice } from '@/lib/today';

type Props = {
  title: string;
  choices: Choice[];
  onPick(dayId: string): void;
  onClose(): void;
};

/** Which of the plan's workouts to put on a day with nothing on it. */
export function PickWorkout({ title, choices, onPick, onClose }: Props) {
  return (
    <Sheet title={title} onClose={onClose}>
      <Text style={type.body}>Nothing is on your plan then. Pick a workout and it’s there for that day only. Your weekly plan stays as it is.</Text>
      {choices.map(({ day, note }) => (
        <Chip
          key={day.id}
          label={day.title}
          description={[note, day.exercises.length ? `${day.exercises.length} exercises` : null].filter(Boolean).join(' · ')}
          selected={false}
          accessibilityHint="Puts it on that day."
          onPress={() => onPick(day.id)}
        />
      ))}
      <Button label="Not this time" variant="ghost" onPress={onClose} style={styles.quiet} />
    </Sheet>
  );
}

const styles = StyleSheet.create({ quiet: { minHeight: 44 } });
