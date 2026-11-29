import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Chip, ErrorText, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import type { FeedbackKind } from '@/lib/types';

const KINDS: { id: FeedbackKind; label: string; desc: string; placeholder: string }[] = [
  { id: 'bug', label: 'Bug', desc: 'Something isn’t working', placeholder: 'What happened, and what did you expect?' },
  { id: 'idea', label: 'Idea', desc: 'Something you’d like', placeholder: 'What would you like Valere to do?' },
  { id: 'other', label: 'Other', desc: 'Anything else', placeholder: 'Tell us more' },
];

export default function NewFeedback() {
  const store = useStore();
  // Which screen the Feedback button was pressed on, so we know where the problem is.
  const { from } = useLocalSearchParams<{ from?: string }>();
  const [kind, setKind] = useState<FeedbackKind>('idea');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = KINDS.find((k) => k.id === kind)!;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const where = typeof from === 'string' && from ? `\n\nSent from: ${from}` : '';
      await store.submitFeedback(kind, title, (body.trim() + where).trim());
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send it. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label="Send" disabled={title.trim().length === 0} loading={busy} onPress={send} />
          <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
          <ErrorText>{error}</ErrorText>
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        Send feedback
      </Text>
      <Text style={type.body}>Everyone using Valere can see what you send and vote on it.</Text>

      <View style={{ gap: space.sm }}>
        {KINDS.map((k) => (
          <Chip key={k.id} label={k.label} description={k.desc} selected={kind === k.id} onPress={() => setKind(k.id)} />
        ))}
      </View>

      <Text style={type.heading} nativeID="fbTitle">
        Short summary
      </Text>
      <TextInput
        accessibilityLabelledBy="fbTitle"
        value={title}
        onChangeText={setTitle}
        maxLength={120}
        placeholder={kind === 'bug' ? 'e.g. Rest timer stops when I lock my phone' : 'e.g. Let me add my own exercises'}
        placeholderTextColor={colors.placeholder}
        style={styles.input}
      />

      <Text style={type.heading} nativeID="fbBody">
        Details (optional)
      </Text>
      <TextInput
        accessibilityLabelledBy="fbBody"
        value={body}
        onChangeText={setBody}
        maxLength={1900}
        multiline
        placeholder={current.placeholder}
        placeholderTextColor={colors.placeholder}
        style={[styles.input, { minHeight: 120, textAlignVertical: 'top' }]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: 15,
    color: colors.ink,
  },
});
