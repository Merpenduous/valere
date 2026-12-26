import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Card, CoachCard, Loading, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { askVal, NO_ANSWER, SUGGESTED, type ValAnswer } from '@/lib/ask-val';
import { useStore } from '@/lib/auth';
import { useFocusData } from '@/lib/use-async';

type Asked = { asked: string; answer: ValAnswer | null };

/**
 * Ask Val: tap a common question or type your own, and get a short, plain
 * answer. The answers are built in and use the person's own plan and log,
 * so it works with no connection and nothing leaves the phone.
 */
export default function AskVal() {
  const store = useStore();
  const { data } = useFocusData(async () => {
    const [plan, sessions] = await Promise.all([store.getPlan().catch(() => null), store.listSessions().catch(() => [])]);
    return { plan, sessions };
  });
  const [text, setText] = useState('');
  const [asked, setAsked] = useState<Asked[]>([]);

  if (!data) return <Loading />;

  function ask(question: string) {
    const q = question.trim();
    if (!q || !data) return;
    const answer = askVal(q, { plan: data.plan, sessions: data.sessions, now: new Date() });
    // Newest first, so the answer appears right under the box that was just used.
    setAsked((cur) => [{ asked: q, answer }, ...cur.filter((a) => a.asked !== q)]);
    setText('');
  }

  const used = new Set(asked.map((a) => a.answer?.question ?? a.asked));
  const more = SUGGESTED.filter((q) => !used.has(q));

  return (
    <Screen footer={<Button label="Done" variant="outline" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />}>
      <Text style={type.display} accessibilityRole="header">
        Ask Val
      </Text>
      <Text style={type.small}>Tap a question, or type your own. Short, plain answers, based on your plan and your log.</Text>

      <View style={styles.askRow}>
        <TextInput
          accessibilityLabel="Your question"
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => ask(text)}
          returnKeyType="send"
          placeholder="e.g. My knees ache after squats"
          placeholderTextColor={colors.placeholder}
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask"
          accessibilityState={{ disabled: !text.trim() }}
          disabled={!text.trim()}
          onPress={() => ask(text)}
          style={({ pressed }) => [styles.send, !text.trim() && { backgroundColor: colors.disabled }, pressed && { opacity: 0.85 }]}>
          <Text style={styles.sendText}>Ask</Text>
        </Pressable>
      </View>

      {asked.map((a) => (
        <View key={a.asked} style={{ gap: space.sm }} accessibilityLiveRegion="polite">
          <Text style={styles.youAsked}>You asked: {a.asked}</Text>
          {a.answer ? (
            <CoachCard title={a.answer.question}>{a.answer.body.join('\n\n')}</CoachCard>
          ) : (
            <CoachCard title="Not one Val knows yet">{NO_ANSWER}</CoachCard>
          )}
          {a.answer?.link ? (
            <Button
              label={a.answer.link.label}
              variant="outline"
              onPress={() => {
                const href = a.answer!.link!.href;
                if (href === '/about-you') router.push(href);
                else router.navigate(href);
              }}
            />
          ) : null}
        </View>
      ))}

      {more.length ? (
        <Card>
          <Text style={type.heading}>{asked.length ? 'Other things people ask' : 'Things people ask'}</Text>
          {more.map((q) => (
            <Pressable
              key={q}
              accessibilityRole="button"
              accessibilityLabel={q}
              onPress={() => ask(q)}
              style={({ pressed }) => [styles.q, pressed && { opacity: 0.6 }]}>
              <Text style={[type.body, { flex: 1 }]}>{q}</Text>
              <Text style={styles.chev}>›</Text>
            </Pressable>
          ))}
        </Card>
      ) : null}

      <Text style={[type.small, { textAlign: 'center' }]}>
        Val is a coach, not a doctor. For pain that does not settle, or anything about your health, see a medical professional.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  askRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  send: { minHeight: 48, minWidth: 64, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  youAsked: { ...type.small, fontWeight: '600' },
  q: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  chev: { fontSize: 22, color: colors.muted },
});
