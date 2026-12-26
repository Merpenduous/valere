import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Button, Card, ErrorText } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import {
  applySuggestion,
  askForReview,
  factsKey,
  loadLookBack,
  type LookBack,
  lookBack,
  type LookBackState,
  putAway,
  saveLookBack,
  type Suggestion,
  suggestionWords,
  type WeekFacts,
} from '@/lib/look-back';
import { generatePlan } from '@/lib/plan-service';
import type { Profile, WeeklyPlan, WorkoutSession } from '@/lib/types';

type Props = {
  plan: WeeklyPlan;
  sessions: WorkoutSession[];
  profile: Profile | null;
  now: Date;
  /** The plan or the answers were saved. */
  onChanged(): Promise<void>;
};

type Reply = NonNullable<LookBackState['said']>['reply'];

/**
 * Val's look-back at the week, at the top of the Plan tab from Sunday evening
 * to Wednesday. Draws nothing the rest of the time. Which lines and changes
 * it has is worked out in lib/look-back.
 */
export function LookBackCard({ plan, sessions, profile, now, onChanged }: Props) {
  const store = useStore();
  const [state, setState] = useState(() => loadLookBack(store.userId));
  /** What was just changed, until they leave the tab. */
  const [done, setDone] = useState<string | null>(null);
  const answers = profile?.answers ?? null;
  const look = lookBack({ plan, sessions, answers, now, state });

  useFocusEffect(useCallback(() => () => setDone(null), []));

  if (done) {
    return (
      <Card>
        <Text style={type.body} accessibilityLiveRegion="polite">
          {done}
        </Text>
      </Card>
    );
  }
  if (!look) return null;
  const key = factsKey(look.facts);

  function answer(declined?: Suggestion) {
    if (look) setState(saveLookBack(store.userId, putAway(state, look.week, new Date(), declined)));
  }

  async function apply(s: Suggestion, note: string) {
    if (!answers) return;
    const edit = applySuggestion(s, { plan, answers, sessions, now: new Date() });
    const next = edit.plan ?? (await generatePlan(edit.answers ?? answers, store.social, sessions, plan));
    if (edit.answers) await store.saveProfile(profile?.displayName ?? '', edit.answers);
    await store.savePlan(next);
    setDone(note);
    answer();
    await onChanged();
  }

  // A new week, or a workout fixed since, starts the card afresh.
  return (
    <WeekCard
      key={key}
      look={look}
      plan={plan}
      said={state.said?.key === key ? state.said.reply : null}
      askVal={store.social ? (facts) => store.weekReview(facts) : null}
      onSaid={(reply) => setState((cur) => saveLookBack(store.userId, { ...cur, said: { key, reply } }))}
      onApply={apply}
      onNo={answer}
    />
  );
}

type CardProps = {
  look: LookBack;
  plan: WeeklyPlan;
  /** Val's words about these same facts, from an earlier visit. */
  said: Reply | null;
  /** Null without an account: the written words are used right away. */
  askVal: ((facts: WeekFacts) => Promise<unknown>) | null;
  onSaid(reply: Reply): void;
  onApply(s: Suggestion, note: string): Promise<void>;
  /** Puts the card away. With a suggestion, it was a no to that one. */
  onNo(declined?: Suggestion): void;
};

function WeekCard({ look, plan, said, askVal, onSaid, onApply, onNo }: CardProps) {
  // The card waits for Val before it shows anything to tap, so a button never changes under a thumb.
  const [waiting, setWaiting] = useState(!said && askVal !== null);
  const [busy, setBusy] = useState(false);
  // Two quick taps can both land before the button greys out, and a plan is only written once.
  const applying = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!waiting || !askVal) return;
    let here = true;
    askForReview(askVal, look.facts).then((reply) => {
      if (!here) return;
      // Without a reply, the written words are used.
      if (reply) onSaid(reply);
      setWaiting(false);
    });
    return () => {
      here = false;
    };
    // Once per card: `key` on it makes a new one when the facts change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = look.options.find((o) => o.kind === said?.choice) ?? look.options[0];
  const words = suggestionWords(pick, plan, look.working);

  async function apply() {
    if (applying.current) return;
    applying.current = true;
    setBusy(true);
    setError(null);
    try {
      await onApply(pick, words.done);
    } catch {
      setError('Could not change your plan just now. Try again.');
      applying.current = false;
      setBusy(false);
    }
  }

  return (
    <Card highlight>
      <Text style={type.label}>{look.when === 'this' ? 'YOUR WEEK' : 'LAST WEEK'}</Text>
      <Text style={type.title} accessibilityRole="header">
        A look back with Val
      </Text>
      {waiting ? (
        <View style={styles.wait}>
          <ActivityIndicator color={colors.blue} />
          <Text style={[type.body, styles.flex]}>Val is looking at your week…</Text>
        </View>
      ) : (
        <>
          {(said ? [said.message] : look.lines).map((line) => (
            <Text key={line} style={type.body}>
              {line}
            </Text>
          ))}
          <View style={styles.idea}>
            <Text style={type.heading}>{words.title}</Text>
            <Text style={type.body}>{words.body}</Text>
          </View>
          {pick.kind === 'keep' ? (
            <Button label="Sounds good" variant="outline" accessibilityHint="Puts this card away until next week." onPress={() => onNo()} style={styles.button} />
          ) : (
            <View style={styles.row}>
              <Button label="Apply" loading={busy} accessibilityHint="Changes your plan." onPress={apply} style={styles.half} />
              <Button label="No thanks" variant="ghost" disabled={busy} accessibilityHint="Keeps your plan as it is and puts this card away." onPress={() => onNo(pick)} style={styles.half} />
            </View>
          )}
          <ErrorText>{error}</ErrorText>
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  wait: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 120 },
  idea: { gap: 2, marginTop: space.xs },
  button: { minHeight: 48, marginTop: space.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
  half: { flexGrow: 1, minHeight: 48, paddingHorizontal: space.md },
});
