import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';

import { Sheet } from '@/components/sheet';
import { Button, Chip, ErrorText } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { machineSpec } from '@/lib/cardio';
import { MAX_OWN_NAME, type OwnExercise, ownExercisesFor, type Picked, sameName } from '@/lib/own-exercises';
import { GYM_MACHINES, pickActivity, quickPicks } from '@/lib/quick-log';
import type { WorkoutSession } from '@/lib/types';

/** With no signal the list of added names may never come. What was done before is enough to pick from. */
const WAIT_MS = 2500;

type Props = {
  title: string;
  sessions: WorkoutSession[];
  /** What it is now, shown as picked. */
  current?: string;
  /** One that is not offered. */
  without?: string;
  onPick(p: Extract<Picked, { kind: 'cardio' }>): void;
  onClose(): void;
  /** Goes above the list. */
  children?: ReactNode;
};

/** Every kind of cardio there is to pick: what was done before, the person's own, the ideas and the gym machines, or a new name. */
export function CardioChoice({ title, sessions, current, without, onPick, onClose, children }: Props) {
  const store = useStore();
  const [own, setOwn] = useState<OwnExercise[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let here = true;
    const none = () => {
      if (here) setOwn((o) => o ?? []);
    };
    ownExercisesFor(store).list().then((list) => {
      // Once it is on screen nothing in it moves, so a tap never lands on another one.
      if (here) setOwn((o) => o ?? list);
    }, none);
    const wait = setTimeout(none, WAIT_MS);
    return () => {
      here = false;
      clearTimeout(wait);
    };
  }, [store]);

  function pick(typed: string) {
    const res = pickActivity(typed, 'cardio', own ?? [], sessions, new Date());
    if ('error' in res) setError(res.error);
    else if (res.kind === 'cardio') onPick(res);
  }

  const chips = (names: string[]) => (
    <View style={styles.row}>
      {names
        .filter((n) => !without || !sameName(n, without))
        .map((n) => (
          <Chip key={n} label={n} selected={current !== undefined && sameName(n, current)} onPress={() => pick(n)} />
        ))}
    </View>
  );

  return (
    <Sheet title={title} onClose={onClose}>
      {children}
      {own ? (
        <>
          {chips(quickPicks('cardio', own, sessions, Infinity))}
          <Text style={type.heading}>On a gym machine</Text>
          {chips(GYM_MACHINES.map((id) => machineSpec(id).label))}
          <TextInput
            accessibilityLabel="Name of the activity"
            value={name}
            onChangeText={(t) => {
              setName(t);
              setError(null);
            }}
            maxLength={MAX_OWN_NAME}
            placeholder="Or type it, e.g. Pickleball"
            placeholderTextColor={colors.placeholder}
            returnKeyType="done"
            onSubmitEditing={() => (name.trim() ? pick(name) : undefined)}
            style={styles.input}
          />
          <ErrorText>{error}</ErrorText>
          {name.trim() ? <Button label={`Use ${name.trim()}`} onPress={() => pick(name)} /> : null}
        </>
      ) : (
        <ActivityIndicator color={colors.blue} style={{ minHeight: 120 }} />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: { backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space.md, fontSize: 16, color: colors.ink },
});
