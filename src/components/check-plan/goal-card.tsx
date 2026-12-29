import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Card, Chip, ErrorText } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { GOALS, hasReason, toggleGoal } from '@/lib/onboarding-steps';
import type { OnboardingAnswers } from '@/lib/types';

/** What stands between a goal and an answer, in one line, or null. */
export function goalGap(answers: OnboardingAnswers): string | null {
  if (!hasReason(answers.goals, answers.goalNote ?? '')) return 'Val needs a goal to check your plan against.';
  if (answers.goals.includes('event') && !answers.goalNote?.trim() && !answers.runner) return 'Say what you’re training for, like “a 10 mile hike”, so Val can judge it.';
  return null;
}

type Props = {
  answers: OnboardingAnswers;
  /** The date, as typed. */
  by: string;
  byError: string | null;
  onBy(text: string): void;
  /** Saves the goal to their answers. */
  onSave(goals: OnboardingAnswers['goals'], note: string): Promise<void>;
};

/** What the plan is judged against: their goal as it is saved, and when they want to get there. */
export function GoalCard({ answers, by, byError, onBy, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [goals, setGoals] = useState(answers.goals);
  const [note, setNote] = useState(answers.goalNote ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gap = goalGap(answers);
  const names = GOALS.filter((g) => answers.goals.includes(g.id)).map((g) => g.label);

  function open() {
    setGoals(answers.goals);
    setNote(answers.goalNote ?? '');
    setError(null);
    setEditing(true);
  }

  async function save() {
    if (!hasReason(goals, note)) return setError('Pick a goal, or say it in your own words.');
    setBusy(true);
    try {
      await onSave(goals, note.trim());
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card highlight={!!gap}>
      <View style={styles.head}>
        <Text style={type.label}>YOUR GOAL</Text>
        {editing ? null : (
          <Pressable accessibilityRole="button" accessibilityLabel="Change your goal" hitSlop={10} onPress={open}>
            <Text style={[type.small, styles.link]}>Change</Text>
          </Pressable>
        )}
      </View>
      {editing ? (
        <>
          <Text style={type.small}>Up to two. Val uses it for your weights and your next plan too.</Text>
          <View style={styles.chips}>
            {GOALS.map((g) => (
              <Chip key={g.id} label={g.label} selected={goals.includes(g.id)} onPress={() => setGoals(toggleGoal(goals, g.id))} />
            ))}
          </View>
          <TextInput
            accessibilityLabel="Your goal in your own words"
            value={note}
            onChangeText={setNote}
            placeholder={goals.includes('event') ? 'What is it? e.g. a 10 mile hike' : 'Or in your own words'}
            placeholderTextColor={colors.placeholder}
            maxLength={300}
            style={styles.input}
          />
          <ErrorText>{error}</ErrorText>
          <View style={styles.row}>
            <Button label="Save goal" loading={busy} onPress={save} style={styles.half} />
            <Button label="Cancel" variant="ghost" disabled={busy} onPress={() => setEditing(false)} style={styles.half} />
          </View>
        </>
      ) : (
        <>
          {names.length ? <Text style={type.title}>{names.join(' and ')}</Text> : null}
          {answers.goalNote?.trim() ? <Text style={type.body}>“{answers.goalNote.trim()}”</Text> : null}
          {gap ? <Text style={styles.gap}>{gap}</Text> : null}
        </>
      )}
      <View style={styles.by}>
        <Text style={[type.body, { flex: 1 }]} nativeID="checkBy">
          {answers.runner?.raceDate ? 'Race day' : 'By when? If there’s a date'}
        </Text>
        <TextInput
          accessibilityLabelledBy="checkBy"
          accessibilityLabel="The date you want to get there by, if there is one"
          value={by}
          onChangeText={onBy}
          placeholder="5/30/2027"
          placeholderTextColor={colors.placeholder}
          maxLength={10}
          style={[styles.input, styles.date]}
        />
      </View>
      <ErrorText>{byError}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { color: colors.blue, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', gap: space.sm },
  half: { flex: 1 },
  gap: { ...type.body, color: colors.crest, fontWeight: '600' },
  by: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.sm },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, fontSize: 16, backgroundColor: colors.bg, color: colors.ink },
  date: { width: 140 },
});
