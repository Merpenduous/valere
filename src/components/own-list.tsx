import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Card, ErrorText } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { MAX_OWN_NAME, type OwnExercise, ownExercisesFor, renameOwn, renameProblem } from '@/lib/own-exercises';
import { savedPlansFor } from '@/lib/saved-plans';
import { forgetToday } from '@/lib/today-data';
import type { WorkoutSession } from '@/lib/types';

type Props = {
  /** The ones to show: those of one kind. */
  list: OwnExercise[];
  /** Every one of them, so a new name is checked against the other kind too. */
  all: OwnExercise[];
  sessions: WorkoutSession[];
  busy: boolean;
  onPick(name: string): void;
  /** One was renamed or taken off the list. */
  onChanged(): void;
};

/** Exercises the person added, to pick again, rename or take off the list. Nothing when there are none. */
export function OwnList({ list, all, sessions, busy, onPick, onChanged }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  if (!list.length) return null;
  return (
    <Card>
      <Text style={type.heading}>Ones you added</Text>
      {list.map((e) =>
        editing === e.id ? (
          <EditOwn
            key={e.id}
            own={e}
            list={all}
            sessions={sessions}
            onDone={(changed) => {
              setEditing(null);
              if (changed) onChanged();
            }}
          />
        ) : (
          <View key={e.id} style={styles.line}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Add ${e.name}`}
              disabled={busy}
              onPress={() => onPick(e.name)}
              style={({ pressed }) => [styles.name, pressed && { opacity: 0.6 }]}>
              <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Rename or remove ${e.name}`} hitSlop={6} onPress={() => setEditing(e.id)} style={styles.edit}>
              <Text style={[type.small, styles.link]}>Edit</Text>
            </Pressable>
          </View>
        ),
      )}
    </Card>
  );
}

/** Another name for one of them, or off the list. Either way its history stays. */
function EditOwn({ own, list, sessions, onDone }: { own: OwnExercise; list: OwnExercise[]; sessions: WorkoutSession[]; onDone(changed: boolean): void }) {
  const store = useStore();
  const [name, setName] = useState(own.name);
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(what: 'save' | 'remove') {
    if (what === 'save') {
      if (name.trim() === own.name) return onDone(false);
      const problem = renameProblem(name, own, list, sessions);
      if (problem) return setError(problem);
    }
    setBusy(what);
    setError(null);
    try {
      const mine = ownExercisesFor(store);
      if (what === 'remove') await mine.remove(own.id);
      else await renameOwn(store, mine, savedPlansFor(store), own, name);
      forgetToday();
      onDone(true);
    } catch {
      setError(what === 'save' ? 'The new name didn’t reach everything. Check your signal and tap Save again.' : 'Could not remove it. Try again.');
      setBusy(null);
    }
  }

  return (
    <View style={styles.editor}>
      <TextInput accessibilityLabel={`New name for ${own.name}`} value={name} onChangeText={(t) => { setName(t); setError(null); }} maxLength={MAX_OWN_NAME} style={styles.input} />
      <ErrorText>{error}</ErrorText>
      <View style={styles.row}>
        <Button label="Save" loading={busy === 'save'} disabled={busy !== null || !name.trim()} onPress={() => run('save')} style={styles.small} />
        <Button label="Remove" variant="outline" loading={busy === 'remove'} disabled={busy !== null} onPress={() => run('remove')} style={styles.small} />
        <Button label="Cancel" variant="ghost" disabled={busy !== null} onPress={() => onDone(false)} style={styles.small} />
      </View>
      <Text style={type.small}>A new name goes on everything you’ve logged. Removing it only takes it off this list: your history and workouts keep it.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  line: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderTopWidth: 1, borderTopColor: colors.line },
  name: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center' },
  edit: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  link: { color: colors.blue, fontWeight: '700' },
  editor: { gap: space.sm, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: colors.line },
  small: { minHeight: 44, paddingHorizontal: space.md },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: 16,
    color: colors.ink,
  },
});
