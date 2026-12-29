import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Sheet } from '@/components/sheet';
import { Button, ErrorText } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { StopError } from '@/lib/delete-plan';
import { keepCopy, savedAs, savedPlansFor } from '@/lib/saved-plans';
import { savePlanChange } from '@/lib/keep-plan';
import { generatePlan } from '@/lib/plan-service';
import type { Store } from '@/lib/store';
import type { Limitation, OnboardingAnswers, Profile, WeeklyPlan, WorkoutSession } from '@/lib/types';

export type PlanChoice = {
  label: string;
  /** What this does, a line for each thing. */
  lines: string[];
  /** Said while it is being done. */
  working: string;
  /** Does it, and saves it. Nothing has been saved before this is called, but for the copy the person asked for. */
  run: () => Promise<void>;
  /** It takes something away for good, so it is red and never the one that stands out. */
  danger?: boolean;
};

/** New workouts from Val for these answers. They are built before anything is saved. */
export function buildChoice(
  store: Store,
  profile: Pick<Profile, 'displayName' | 'answers'>,
  next: OnboardingAnswers,
  sessions: WorkoutSession[],
  onSaved: () => Promise<void>,
  /** False when there are no workouts to replace. */
  replaces = true,
): PlanChoice {
  return {
    label: 'Build new workouts',
    lines: [`Val writes ${next.daysPerWeek} new workouts.${replaces ? ' They replace the ones you have, and any exercises you swapped or added.' : ''}`],
    working: 'Val is writing your workouts. This can take a minute.',
    run: async () => {
      const plan = await generatePlan(next, store.social, sessions);
      await savePlanChange(store, profile, { answers: next, plan });
      await onSaved();
    },
  };
}

/**
 * Asked before anything replaces someone's workouts. The first choice is the
 * easy one and stands out. A copy of the plan in use can be saved first, which
 * is on unless these workouts are saved already. Closing it changes nothing.
 */
export function PlanQuestion({
  title,
  intro,
  current,
  limitations,
  choices,
  cancel,
  noCopy,
  onClose,
}: {
  title: string;
  intro: string;
  /** The plan in use, which is what the copy is of. Null when there is none to lose. */
  current: WeeklyPlan | null;
  limitations?: Limitation[];
  choices: PlanChoice[];
  cancel: string;
  /** What happens without the copy, said when it is switched off. */
  noCopy?: string;
  onClose: () => void;
}) {
  const store = useStore();
  const [copy, setCopy] = useState(true);
  const [already, setAlready] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let open = true;
    savedPlansFor(store)
      .list()
      .then((saved) => open && setAlready(savedAs(current, saved)?.name ?? null))
      // Not knowing only means the copy is still offered. Saving it checks again.
      .catch(() => undefined);
    return () => {
      open = false;
    };
  }, [store, current]);

  async function choose(i: number) {
    if (busy !== null) return;
    setBusy(i);
    setError(null);
    try {
      if (current && copy && !already) {
        try {
          await keepCopy(savedPlansFor(store), current, limitations, new Date());
        } catch (e) {
          setError(`${e instanceof Error ? e.message : 'Could not save a copy.'} Your plan has not changed.`);
          return;
        }
      }
      await choices[i].run();
    } catch (e) {
      setError(e instanceof StopError ? e.message : `${e instanceof Error ? e.message : 'That did not save.'} Try again.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet title={title} busy={busy !== null} onClose={onClose}>
      <Text style={type.body}>{intro}</Text>
      {choices.map((c, i) => (
        <Pressable
          key={c.label}
          accessibilityRole="button"
          accessibilityLabel={`${c.label}. ${c.lines.join(' ')}`}
          accessibilityState={{ disabled: busy !== null, busy: busy === i }}
          disabled={busy !== null}
          onPress={() => choose(i)}
          style={({ pressed }) => [styles.choice, i === 0 && !c.danger && styles.first, pressed && { opacity: 0.8 }, busy !== null && busy !== i && { opacity: 0.45 }]}>
          <View style={styles.choiceHead}>
            <Text style={[type.heading, styles.choiceTitle, c.danger ? { color: colors.crest } : i === 0 && { color: colors.blue }]}>{c.label}</Text>
            {busy === i ? <ActivityIndicator color={c.danger ? colors.crest : colors.blue} /> : null}
          </View>
          {busy === i ? (
            <Text style={type.small} accessibilityLiveRegion="polite">
              {c.working}
            </Text>
          ) : (
            c.lines.map((line) => (
              <Text key={line} style={type.small}>
                {line}
              </Text>
            ))
          )}
        </Pressable>
      ))}
      {!current ? null : already ? (
        <Text style={type.small}>The plan you have now is already saved as “{already}”.</Text>
      ) : (
        <View style={styles.copy}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[type.body, { fontWeight: '700' }]}>Save a copy of my plan first</Text>
            <Text style={type.small}>{copy || !noCopy ? 'You can go back to it from Saved plans.' : noCopy}</Text>
          </View>
          <Switch
            value={copy}
            disabled={busy !== null}
            onValueChange={setCopy}
            trackColor={{ true: colors.blue, false: colors.line }}
            accessibilityLabel="Save a copy of my plan first"
          />
        </View>
      )}
      <ErrorText>{error}</ErrorText>
      <Button label={cancel} variant="ghost" disabled={busy !== null} onPress={onClose} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  choice: { minHeight: 64, borderRadius: radius.md, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card, padding: space.md, gap: 4 },
  first: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  choiceHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  choiceTitle: { flexShrink: 1, fontSize: 16 },
  copy: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
});
