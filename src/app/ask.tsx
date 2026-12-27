import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, CoachCard, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { askRequest, type AskAnswer, MAX_QUESTION, SEE_DOCTOR_TITLE, sendQuestion, type Warning, warningIn } from '@/lib/ask-val';
import { useStore } from '@/lib/auth';
import { COMMON_QUESTIONS, type CommonQuestion } from '@/lib/common-questions';
import { sendableName } from '@/lib/val-request';

/** Questions a new lifter has: written answers first, which always work, then one of their own for Val. Opened over a how-to guide or a workout. */
export default function AskScreen() {
  const params = useLocalSearchParams<{ exercise?: string }>();
  const store = useStore();
  const exercise = sendableName(params.exercise);

  return (
    <Screen footer={<Button label="Done" onPress={() => router.back()} />}>
      <Text style={type.display} accessibilityRole="header">
        Got a question?
      </Text>
      <Text style={type.body}>Everyone who starts has these. Tap one for the answer.</Text>

      <Card style={{ gap: 0, paddingVertical: space.xs }}>
        {COMMON_QUESTIONS.map((q, i) => (
          <Question key={q.id} item={q} first={i === 0} />
        ))}
      </Card>

      {store.social ? (
        <AskBox exercise={exercise} />
      ) : (
        <Card>
          <Text style={type.heading}>Ask your own</Text>
          <Text style={type.body}>Val can answer your own questions once you sign in with an account. The answers above work without one.</Text>
        </Card>
      )}
    </Screen>
  );
}

function Question({ item, first }: { item: CommonQuestion; first: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={!first && styles.line}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? 'Hides the answer.' : 'Shows the answer.'}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.question, pressed && { opacity: 0.6 }]}>
        <Text style={[type.heading, styles.flex]}>{item.question}</Text>
        <Icon name={open ? 'up' : 'down'} color={colors.muted} size={20} />
      </Pressable>
      {open ? (
        <View style={styles.answer}>
          {item.answer.map((p) => (
            <Text key={p} style={type.body}>
              {p}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** One question, one answer. Nothing is kept: leaving the screen clears both. */
function AskBox({ exercise }: { exercise: string | null }) {
  const store = useStore();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  // Two quick taps are one question, and only one off today's count.
  const asking = useRef(false);
  const [warning, setWarning] = useState<Warning | null>(null);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  async function ask(anyway = false) {
    if (asking.current) return;
    setAnswer(null);
    setFailed(null);
    // Some words can't wait for a server, so they are looked for here first.
    const urgent = anyway ? null : warningIn(question);
    setWarning(urgent);
    if (urgent) return;
    asking.current = true;
    setBusy(true);
    const request = askRequest(question, exercise, await store.getCoachProfile().catch(() => null));
    if (request) {
      const reply = await sendQuestion((r) => store.askVal(r), request);
      if ('answer' in reply) setAnswer(reply.answer);
      else {
        setFailed(reply.failed);
        // No answer came, so the words that were waved away are worth having again.
        setWarning(warningIn(question));
      }
    }
    asking.current = false;
    setBusy(false);
  }

  return (
    <Card>
      <Text style={type.heading} nativeID="askVal">
        {exercise ? `Ask Val about ${exercise}` : 'Ask Val your own'}
      </Text>
      <TextInput
        accessibilityLabelledBy="askVal"
        accessibilityLabel="Your question"
        value={question}
        onChangeText={setQuestion}
        editable={!busy}
        maxLength={MAX_QUESTION}
        multiline
        placeholder="e.g. Where should I feel this one?"
        placeholderTextColor={colors.placeholder}
        style={styles.input}
      />
      <Text style={type.small}>
        {question.length} of {MAX_QUESTION}
      </Text>
      <Button label="Ask Val" loading={busy} disabled={!question.trim()} onPress={() => ask()} style={styles.button} />

      <View accessibilityLiveRegion="polite" style={styles.reply}>
        {warning ? (
          <StopCard title={warning.title} lines={warning.lines}>
            <Button label="That’s not what I meant. Ask Val" variant="ghost" onPress={() => ask(true)} style={styles.button} />
          </StopCard>
        ) : null}
        {answer?.seeDoctor ? <StopCard title={SEE_DOCTOR_TITLE} lines={[answer.answer]} /> : null}
        {answer && !answer.seeDoctor ? <CoachCard title="Val">{answer.answer}</CoachCard> : null}
        {failed ? <Text style={type.body}>{failed}</Text> : null}
      </View>

      <Text style={type.small}>Val is an AI coach, not a doctor.</Text>
      <Text style={type.small}>
        Only your question{exercise ? ', the exercise' : ''}, your experience and your sore spots are sent. Never your name or health readings. Valere doesn’t keep the question or the answer.
      </Text>
    </Card>
  );
}

function StopCard({ title, lines, children }: { title: string; lines: string[]; children?: React.ReactNode }) {
  return (
    <View style={styles.stop} accessibilityRole="alert">
      <Text style={[type.title, { color: colors.crest }]}>{title}</Text>
      {lines.map((l) => (
        <Text key={l} style={[type.body, { fontSize: 15, lineHeight: 22 }]}>
          {l}
        </Text>
      ))}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  line: { borderTopWidth: 1, borderTopColor: colors.line },
  question: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  answer: { gap: space.sm, paddingBottom: space.md },
  input: {
    minHeight: 88,
    textAlignVertical: 'top',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: 16,
    color: colors.ink,
  },
  button: { minHeight: 48 },
  reply: { gap: space.sm },
  stop: { gap: space.sm, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.crest, backgroundColor: colors.crestSoft, padding: space.lg },
});
