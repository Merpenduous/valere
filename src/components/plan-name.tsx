import { useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';

import { Sheet } from '@/components/sheet';
import { Button, ErrorText } from '@/components/ui';
import { colors, radius, type } from '@/constants/theme';
import { MAX_PLAN_NAME, nameProblem, type SavedPlan } from '@/lib/saved-plans';

/** Asks for a plan's name, to save it or to rename it. */
export function PlanName({
  title,
  note,
  start,
  saved,
  id,
  onSave,
  onClose,
}: {
  title: string;
  note?: string;
  start: string;
  saved: SavedPlan[];
  /** The plan being renamed, if it is a rename. */
  id?: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const problem = nameProblem(name, saved, id);
    setError(problem);
    if (problem || busy) return;
    setBusy(true);
    try {
      await onSave(name.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={title} busy={busy} onClose={onClose}>
      {note ? <Text style={type.small}>{note}</Text> : null}
      <TextInput
        value={name}
        onChangeText={(t) => {
          setName(t);
          setError(null);
        }}
        accessibilityLabel="Plan name"
        placeholder="e.g. Winter strength"
        placeholderTextColor={colors.placeholder}
        maxLength={MAX_PLAN_NAME}
        selectTextOnFocus
        autoFocus
        returnKeyType="done"
        onSubmitEditing={save}
        style={styles.input}
      />
      <ErrorText>{error}</ErrorText>
      <Button label="Save" loading={busy} onPress={save} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 16,
    backgroundColor: colors.bg,
    color: colors.ink,
  },
});
