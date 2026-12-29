import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { PlanQuestion } from '@/components/plan-question';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { KIND_LABEL, mergeEquipment, toSaved } from '@/lib/equipment';
import { getPhoto } from '@/lib/equipment-scan';
import { hasWorkouts } from '@/lib/keep-plan';
import { generatePlan } from '@/lib/plan-service';
import type { OnboardingAnswers, ScannedEquipment, ScannedExercise, ScanResult, WeeklyPlan } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

function ExerciseLine({ e }: { e: ScannedExercise }) {
  return (
    <View style={styles.exRow}>
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
        <Text style={type.small}>{e.cue}</Text>
        <HowToLink name={e.name} cue={e.cue} />
      </View>
      <Text style={[type.small, { fontWeight: '700' }]}>
        {e.reps}
        {e.timed ? ' s' : ' reps'}
      </Text>
    </View>
  );
}

/** Scan gym machines with the camera; Val names them and plans around them. */
export default function EquipmentScreen() {
  const store = useStore();
  const { data: profile, loading, reload } = useFocusData(() => store.getProfile());
  const [busy, setBusy] = useState<'camera' | 'library' | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  // The plan a new one would replace, while the person is being asked about it.
  const [replacing, setReplacing] = useState<WeeklyPlan | null>(null);

  if (loading && !profile) return <Loading />;
  const answers = profile?.answers ?? null;
  const gym = answers?.scannedEquipment ?? [];

  if (!answers) {
    return (
      <Screen footer={<Button label="Back" variant="ghost" onPress={() => router.back()} />}>
        <Text style={type.display}>My gym</Text>
        <CoachCard title="Set up your plan first">
          Answer a few questions so Val knows your goals, then come back to scan the machines at your gym.
        </CoachCard>
        <Button label="Set up my plan" onPress={() => router.push('/onboarding')} />
      </Screen>
    );
  }

  async function scan(source: 'camera' | 'library') {
    setBusy(source);
    setError(null);
    setBlocked(false);
    setSavedNote(null);
    try {
      const outcome = await getPhoto(source);
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'denied') {
        setBlocked(!outcome.canAskAgain);
        setError(
          outcome.canAskAgain
            ? 'Val needs the camera to see the machine. Tap Scan a machine and choose Allow, or pick a photo instead.'
            : 'Camera access is off for Valentior. Turn it on in Settings, or pick a photo instead.',
        );
        return;
      }
      setPreview(outcome.photo.uri);
      setResult(null);
      setResult(await store.identifyEquipment(outcome.photo.base64));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not scan that. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function saveAnswers(next: OnboardingAnswers) {
    await store.saveProfile(profile?.displayName ?? '', next);
    await reload();
  }

  async function keep() {
    if (!result?.items.length || !answers) return;
    setSaving(true);
    setError(null);
    try {
      await saveAnswers({ ...answers, scannedEquipment: mergeEquipment(gym, toSaved(result.items)) });
      const names = result.items.map((i) => i.name).join(', ');
      setSavedNote(`Saved ${names} to your gym.`);
      setResult(null);
      setPreview(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that. Try again.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(item: ScannedEquipment) {
    if (!answers) return;
    setError(null);
    try {
      await saveAnswers({ ...answers, scannedEquipment: gym.filter((g) => g.id !== item.id) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove that. Try again.');
    }
  }

  async function build(from: OnboardingAnswers) {
    // A runner's runs already done this week keep their day in the new plan.
    const sessions = from.runner ? await store.listSessions() : [];
    await store.savePlan(await generatePlan(from, store.social, sessions));
    setReplacing(null);
    router.navigate('/plan');
  }

  /** With a plan already there, ask before its workouts are replaced. */
  async function rebuild() {
    if (!answers) return;
    setRebuilding(true);
    setError(null);
    try {
      const current = await store.getPlan();
      if (hasWorkouts(current)) setReplacing(current);
      else await build(answers);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not build a new plan. Try again.');
    } finally {
      setRebuilding(false);
    }
  }

  return (
    <Screen footer={<Button label="Back" variant="ghost" onPress={() => router.back()} />}>
      <Text style={type.display} accessibilityRole="header">
        My gym
      </Text>
      <CoachCard title="Show Val your gym">
        Point your camera at a machine, rack or set of dumbbells. Val names it, suggests moves you can do on it, and builds
        your plan around what your gym has. Valentior asks to use your camera for this. The photo is only used to name the
        equipment and isn’t saved.
      </CoachCard>

      <View style={{ gap: space.sm }}>
        <Button
          label={busy === 'camera' ? 'Val is looking…' : 'Scan a machine'}
          icon={<Icon name="camera" color="#FFFFFF" size={18} />}
          loading={busy !== null && busy === 'camera'}
          disabled={busy !== null || saving}
          onPress={() => scan('camera')}
          accessibilityHint="Opens the camera. Val identifies the equipment in the photo."
        />
        <Button
          label={busy === 'library' ? 'Val is looking…' : 'Choose a photo'}
          variant="outline"
          loading={busy === 'library'}
          disabled={busy !== null || saving}
          onPress={() => scan('library')}
        />
      </View>

      {error ? <ErrorText>{error}</ErrorText> : null}
      {blocked ? <Button label="Open Settings" variant="ghost" onPress={() => Linking.openSettings()} /> : null}
      {savedNote ? (
        <Card>
          <Text style={[type.body, { color: colors.green, fontWeight: '700' }]}>{savedNote}</Text>
          <Text style={type.small}>Scan more, or ask Val for a fresh plan that uses them.</Text>
        </Card>
      ) : null}

      {preview && (busy || result) ? (
        <Card highlight>
          <Image source={{ uri: preview }} style={styles.preview} contentFit="cover" accessibilityLabel="Your photo" />
          {busy ? <Text style={type.small}>Val is looking at your photo…</Text> : null}
          {result ? (
            <>
              <Text style={type.body}>{result.message}</Text>
              {result.items.map((item, idx) => (
                <View key={`${idx}-${item.name}`} style={{ gap: space.xs }}>
                  <Text style={type.label}>{KIND_LABEL[item.kind].toUpperCase()}</Text>
                  <Text style={type.title}>{item.name}</Text>
                  {item.exercises.map((e, i) => (
                    <ExerciseLine key={`${i}-${e.name}`} e={e} />
                  ))}
                </View>
              ))}
              {result.items.length ? (
                <Button label="Save to my gym" loading={saving} onPress={keep} />
              ) : (
                <Tip>Get close enough that the machine fills most of the photo, in good light.</Tip>
              )}
              <Button
                label="Not right, discard"
                variant="ghost"
                disabled={saving}
                onPress={() => {
                  setResult(null);
                  setPreview(null);
                }}
              />
            </>
          ) : null}
        </Card>
      ) : null}

      <Text style={[type.heading, { marginTop: space.md }]}>
        Saved equipment {gym.length ? `(${gym.length})` : ''}
      </Text>
      {gym.length === 0 ? (
        <Text style={type.small}>Nothing yet. Scan your first machine above.</Text>
      ) : (
        gym.map((item) => (
          <Card key={item.id}>
            <View style={styles.savedHead}>
              <View style={{ flex: 1 }}>
                <Text style={type.label}>{KIND_LABEL[item.kind].toUpperCase()}</Text>
                <Text style={type.title}>{item.name}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${item.name} from my gym`}
                onPress={() => remove(item)}
                hitSlop={8}
                style={({ pressed }) => [styles.remove, pressed && { opacity: 0.5 }]}>
                <Icon name="close" color={colors.muted} size={18} />
              </Pressable>
            </View>
            <Text style={type.small}>{item.exercises.map((e) => e.name).join(' · ')}</Text>
          </Card>
        ))
      )}

      {gym.length ? (
        <Button
          label="Ask Val for a plan with my gym"
          variant="outline"
          loading={rebuilding}
          disabled={busy !== null || saving}
          onPress={rebuild}
        />
      ) : null}

      {replacing ? (
        <PlanQuestion
          title="Replace your workouts?"
          intro="A plan with your gym takes the place of the one you have now."
          current={replacing}
          limitations={answers.limitations}
          choices={[
            {
              label: 'Build new workouts',
              lines: ['Val writes new workouts that use the gear you scanned. They replace the ones you have, and any exercises you swapped.'],
              working: 'Val is writing your workouts. This can take a minute.',
              run: () => build(answers),
            },
          ]}
          cancel="Keep the plan I have"
          onClose={() => setReplacing(null)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', height: 200, borderRadius: radius.md, backgroundColor: colors.line },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  savedHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  remove: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
});
