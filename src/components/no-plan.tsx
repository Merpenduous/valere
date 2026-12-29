import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { Button, Card, ErrorText } from '@/components/ui';
import { type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { listDayNames } from '@/lib/keep-plan';
import { scheduleFor } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import type { OnboardingAnswers, WorkoutSession } from '@/lib/types';

/** The Plans tab for someone who has set up before and has no plan now: four ways to get one, the quickest first. */
export function NoPlan({ answers, sessions, onPlan }: { answers: OnboardingAnswers; sessions: WorkoutSession[]; onPlan: () => Promise<void> }) {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const days = scheduleFor(answers);

  async function build() {
    setBusy(true);
    setError(null);
    try {
      await store.savePlan(await generatePlan(answers, store.social, sessions));
      await onPlan();
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'That did not save.'} Try again.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <Text style={type.title}>No plan right now</Text>
        <Text style={type.body}>Your history and progress are all still here. Get new workouts whenever you like.</Text>
        <Button label="Ask Val for a new plan" loading={busy} onPress={build} />
        <Text style={type.small} accessibilityLiveRegion="polite">
          {busy ? 'Val is writing your workouts. This can take a minute.' : `${days.length} workouts, on ${listDayNames(days)}, from the answers you gave before.`}
        </Text>
        <ErrorText>{error}</ErrorText>
      </Card>
      <Button label="Use a saved plan" variant="outline" disabled={busy} onPress={() => router.push('/saved-plans')} />
      <Button label="Put in my own plan" variant="outline" disabled={busy} accessibilityHint="Type or paste a plan, and Val says if it fits your goal." onPress={() => router.push('/check-plan')} />
      <Button label="Change my answers first" variant="outline" disabled={busy} accessibilityHint="Days, time, equipment and anything to work around. Then Val builds a plan." onPress={() => router.push('/onboarding')} />
    </>
  );
}
