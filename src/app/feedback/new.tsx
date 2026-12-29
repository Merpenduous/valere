import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Chip, ErrorText, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { pickFeedbackImage } from '@/lib/feedback-image';
import type { FeedbackImage, FeedbackKind } from '@/lib/types';

const KINDS: { id: FeedbackKind; label: string; desc: string; placeholder: string }[] = [
  { id: 'bug', label: 'Bug', desc: 'Something isn’t working', placeholder: 'What happened, and what did you expect?' },
  { id: 'idea', label: 'Idea', desc: 'Something you’d like', placeholder: 'What would you like Valentior to do?' },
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
  const [image, setImage] = useState<{ image: FeedbackImage; uri: string } | null>(null);
  const [picking, setPicking] = useState<'camera' | 'library' | null>(null);
  const [blocked, setBlocked] = useState(false);
  const current = KINDS.find((k) => k.id === kind)!;

  async function attach(source: 'camera' | 'library') {
    setPicking(source);
    setError(null);
    setBlocked(false);
    try {
      const outcome = await pickFeedbackImage(source);
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'denied') {
        setBlocked(!outcome.canAskAgain);
        setError(
          outcome.canAskAgain
            ? 'Valentior needs the camera to take a photo. Tap Take a photo and choose Allow, or pick a screenshot instead.'
            : 'Camera access is off for Valentior. Turn it on in Settings, or pick a screenshot instead.',
        );
        return;
      }
      setImage({ image: outcome.image, uri: outcome.uri });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add that picture. Try again.');
    } finally {
      setPicking(null);
    }
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const where = typeof from === 'string' && from ? `\n\nSent from: ${from}` : '';
      await store.submitFeedback(kind, title, (body.trim() + where).trim(), image?.image ?? null);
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
          {blocked ? <Button label="Open Settings" variant="ghost" onPress={() => Linking.openSettings()} /> : null}
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        Send feedback
      </Text>
      <Text style={type.body}>Everyone using Valentior can see what you send and vote on it.</Text>
      <Button
        label="Vote on feedback"
        variant="outline"
        accessibilityHint="Shows what people have sent, with votes. What you typed here stays."
        onPress={() => router.push({ pathname: '/feedback', params: { writing: '1' } })}
      />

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

      <Text style={type.heading}>Screenshot or photo (optional)</Text>
      {image ? (
        <View style={{ gap: space.sm }}>
          <Image
            source={{ uri: image.uri }}
            accessibilityLabel="Attached picture"
            contentFit="contain"
            style={[styles.preview, { aspectRatio: image.image.width / Math.max(1, image.image.height) }]}
          />
          <Pressable accessibilityRole="button" onPress={() => setImage(null)} hitSlop={8}>
            <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Remove picture</Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ gap: space.sm }}>
          <Button
            label="Add a screenshot"
            variant="outline"
            loading={picking === 'library'}
            disabled={picking !== null}
            onPress={() => attach('library')}
          />
          <Button
            label="Take a photo"
            variant="ghost"
            loading={picking === 'camera'}
            disabled={picking !== null}
            onPress={() => attach('camera')}
          />
          <Text style={type.small}>Everyone using Valentior can see pictures you attach, so leave out anything private.</Text>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', maxHeight: 360, borderRadius: radius.md, backgroundColor: colors.card },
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
