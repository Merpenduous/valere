import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Chip, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { ageFrom, paceWord, parseBirthYear, progressionFor } from '@/lib/coach';
import type { Experience, OnboardingAnswers } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const EXPERIENCE: { id: Experience; label: string }[] = [
  { id: 'new', label: 'Brand new: I have never really lifted' },
  { id: 'tried', label: 'I have tried, but never stuck with it' },
  { id: 'returning', label: 'I used to train and want to restart' },
];

/** Age and experience, which set how much Val suggests lifting and how fast to add weight. */
export default function AboutYou() {
  const store = useStore();
  const { data, error } = useFocusData(() => store.getProfile());

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t load your profile">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  if (!data.answers) {
    return (
      <Screen>
        <CoachCard title="Set up your plan first">Val asks your age when you build your first plan.</CoachCard>
        <Button label="Set up my plan" onPress={() => router.replace('/onboarding')} />
      </Screen>
    );
  }
  return <Form displayName={data.displayName} answers={data.answers} />;
}

function Form({ displayName, answers }: { displayName: string; answers: OnboardingAnswers }) {
  const store = useStore();
  const [year, setYear] = useState(answers.birthYear ? String(answers.birthYear) : '');
  const [experience, setExperience] = useState<Experience>(answers.experience);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const birthYear = year.trim() ? parseBirthYear(year) : null;
  const invalid = year.trim() !== '' && birthYear === null;
  const age = ageFrom(birthYear);
  const sample = progressionFor({ birthYear, experience, goals: answers.goals, limitations: answers.limitations }, 'Goblet squat', 30);
  const sampleUpper = progressionFor({ birthYear, experience, goals: answers.goals, limitations: answers.limitations }, 'Dumbbell bench press', 20);

  async function save() {
    if (invalid) return;
    setSaving(true);
    setSaveError(null);
    try {
      await store.saveProfile(displayName, { ...answers, birthYear, experience });
      router.back();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setSaving(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label="Save" loading={saving} disabled={invalid} onPress={save} />
          <Button label="Cancel" variant="ghost" onPress={() => router.back()} disabled={saving} />
          <ErrorText>{saveError}</ErrorText>
        </>
      }>
      <Text style={type.display}>About you</Text>
      <Text style={type.small}>
        Val uses this to suggest your weights and how quickly to add more. Groups you share full workouts with can see it,
        so their phone suggests the right weights for you too.
      </Text>

      <View style={{ gap: space.sm }}>
        <Text style={type.heading} nativeID="birthYearLabel">
          What year were you born?
        </Text>
        <TextInput
          accessibilityLabelledBy="birthYearLabel"
          value={year}
          onChangeText={(t) => setYear(t.replace(/[^0-9]/g, '').slice(0, 4))}
          placeholder="e.g. 1985"
          placeholderTextColor={colors.placeholder}
          keyboardType="number-pad"
          maxLength={4}
          style={styles.input}
        />
        {invalid ? <ErrorText>Enter a four-digit year, like 1985.</ErrorText> : null}
      </View>

      <View style={{ gap: space.sm }}>
        <Text style={type.heading}>How much have you trained?</Text>
        {EXPERIENCE.map((x) => (
          <Chip key={x.id} label={x.label} selected={experience === x.id} onPress={() => setExperience(x.id)} />
        ))}
      </View>

      <Tip>
        {age !== null ? `At ${age}, ` : ''}Val would add about {sample.step} lb to a squat {paceWord(sample.everyDays)} and{' '}
        {sampleUpper.step} lb to a press {paceWord(sampleUpper.everyDays)}, as long as your sets feel Just right. Easy sets
        move faster; hard ones hold the weight.
      </Tip>
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
    backgroundColor: colors.card,
    color: colors.ink,
  },
});
