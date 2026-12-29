import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { big } from '@/components/family/text';
import { Icon } from '@/components/icon';
import { Button, ErrorText, ProgressBar, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { clock, LIMITS } from '@/lib/family';
import { type PickedMedia, pickPhotos, pickVideo, takePhoto } from '@/lib/family-media';
import { rememberPosted } from '@/lib/family-seen';
import { familyStoreFor } from '@/lib/family-store';

type Source = 'camera' | 'photos' | 'video';

/** Write something, add pictures or a video, and post it to the family. */
export default function NewFamilyPost() {
  const main = useStore();
  const [store] = useState(() => familyStoreFor(main));
  const { familyId, name, start, question, text: begin } = useLocalSearchParams<{ familyId: string; name?: string; start?: Source; question?: string; text?: string }>();
  const [text, setText] = useState(begin ?? '');
  const [media, setMedia] = useState<PickedMedia[]>([]);
  const [picking, setPicking] = useState<Source | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  const stopper = useRef<AbortController | null>(null);

  const hasVideo = media[0]?.kind === 'video';
  const room = hasVideo ? 0 : LIMITS.photos - media.length;

  const add = useCallback(async (source: Source, space: number) => {
    setPicking(source);
    setError(null);
    setBlocked(false);
    try {
      const got = await (source === 'camera' ? takePhoto() : source === 'video' ? pickVideo() : pickPhotos(space));
      if (got.kind === 'picked') setMedia((m) => (got.media[0].kind === 'video' ? got.media : [...m.filter((x) => x.kind === 'photo'), ...got.media].slice(0, LIMITS.photos)));
      else if (got.kind === 'denied') {
        setBlocked(!got.canAskAgain);
        setError(got.canAskAgain ? 'Valentior needs the camera to take a picture. Tap Take a picture again and choose Allow.' : 'The camera is off for Valentior. You can turn it on in Settings, or choose a picture you already have.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add that. Try again.');
    } finally {
      setPicking(null);
    }
  }, []);

  // Tapping Picture or Video on the feed goes straight to choosing one.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !start) return;
    started.current = true;
    // Once the screen has finished sliding in: an iPhone won't open the picker over a moving one.
    const t = setTimeout(() => add(start, LIMITS.photos), 500);
    return () => clearTimeout(t);
  }, [start, add]);

  async function send() {
    if (!store) return;
    setSending(0);
    setError(null);
    const stop = new AbortController();
    stopper.current = stop;
    try {
      await store.post(familyId, { text, question: question ?? null, media }, { onProgress: setSending, signal: stop.signal });
      rememberPosted(store.userId, familyId);
      router.back();
    } catch (e) {
      // Everything written and picked is still here, to try again.
      if (!stop.signal.aborted) setError(e instanceof Error ? e.message : 'That didn’t send. Try again.');
      setSending(null);
    }
  }

  async function cancel() {
    if ((text.trim() && text !== begin) || media.length) {
      if (!(await confirmDestructive('Throw this away?', 'What you wrote and picked won’t be posted.', 'Throw away'))) return;
    }
    router.back();
  }

  // Android's back button asks first too, and waits while something is being sent.
  const onBack = useRef(() => {});
  useEffect(() => {
    onBack.current = () => {
      if (sending === null) cancel();
    };
  });
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        onBack.current();
        return true;
      });
      return () => sub.remove();
    }, []),
  );

  if (sending !== null) {
    return (
      <Screen>
        <View style={styles.sending} accessibilityLiveRegion="polite">
          <Text style={type.title}>{media.length ? (hasVideo ? 'Sending your video' : media.length > 1 ? 'Sending your pictures' : 'Sending your picture') : 'Posting'}</Text>
          {media.length ? (
            <View style={{ width: '80%' }}>
              <ProgressBar value={sending} />
            </View>
          ) : null}
          <Text style={big.small}>Keep Valentior open until it’s done.</Text>
          {media.length && sending < 1 ? <Button label="Stop" variant="ghost" onPress={() => stopper.current?.abort()} /> : null}
        </View>
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          {blocked ? <Button label="Open Settings" variant="ghost" onPress={() => Linking.openSettings()} /> : null}
          <Button label="Post" disabled={(!text.trim() && !media.length) || picking !== null} onPress={send} />
          <Button label="Cancel" variant="ghost" onPress={cancel} />
        </>
      }>
      <View style={{ gap: 2 }}>
        <Text style={type.display} accessibilityRole="header">
          {question ? 'Your answer' : 'Share something'}
        </Text>
        <Text style={big.small}>{name ? `Everyone in ${name} will see it, and nobody else.` : 'Your family will see it, and nobody else.'}</Text>
      </View>
      {question ? <Text style={styles.question}>{question}</Text> : null}

      <TextInput
        accessibilityLabel={question ? 'Your answer' : 'Your message'}
        value={text}
        onChangeText={setText}
        maxLength={LIMITS.text}
        multiline
        autoFocus={!start}
        placeholder={question ? 'A word or a whole story' : 'What’s going on where you are?'}
        placeholderTextColor={colors.placeholder}
        style={[big.input, styles.text]}
      />

      {hasVideo ? (
        <View style={styles.video}>
          <Icon name="video" color="#FFFFFF" size={30} />
          <Text style={styles.videoText}>Your video{media[0].seconds ? ` · ${clock(media[0].seconds)}` : ''}</Text>
          <Remove label="Remove the video" onPress={() => setMedia([])} />
        </View>
      ) : media.length ? (
        <View style={styles.grid}>
          {media.map((m, i) => (
            <View key={m.uri} style={styles.cell}>
              <Image source={{ uri: m.uri }} accessibilityLabel={`Picture ${i + 1}`} contentFit="cover" style={styles.photo} />
              <Remove label={`Remove picture ${i + 1}`} onPress={() => setMedia(media.filter((x) => x !== m))} />
            </View>
          ))}
        </View>
      ) : null}

      {room > 0 ? (
        <View style={{ gap: space.sm }}>
          <Button
            label={media.length ? 'Add another picture' : 'Choose pictures'}
            variant="outline"
            icon={<Icon name="photos" color={colors.blue} size={22} />}
            loading={picking === 'photos'}
            disabled={picking !== null}
            onPress={() => add('photos', room)}
          />
          <Button
            label="Take a picture"
            variant="outline"
            icon={<Icon name="camera" color={colors.blue} size={22} />}
            loading={picking === 'camera'}
            disabled={picking !== null}
            onPress={() => add('camera', room)}
          />
          {media.length ? null : (
            <Button
              label="Choose a video"
              variant="outline"
              icon={<Icon name="video" color={colors.blue} size={22} />}
              loading={picking === 'video'}
              disabled={picking !== null}
              onPress={() => add('video', 1)}
            />
          )}
          <Text style={big.small}>Up to {LIMITS.photos} pictures, or one video of up to a minute. To film something new, use your phone’s camera first.</Text>
        </View>
      ) : null}
    </Screen>
  );
}

function Remove({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6} style={styles.remove}>
      <Icon name="close" color="#FFFFFF" size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  question: { fontSize: 20, lineHeight: 27, fontWeight: '700', color: colors.crest },
  text: { minHeight: 130, textAlignVertical: 'top' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cell: { flexBasis: '47%', flexGrow: 1 },
  photo: { width: '100%', aspectRatio: 1, borderRadius: radius.md, backgroundColor: colors.line },
  remove: { position: 'absolute', top: 8, right: 8, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(14, 26, 43, 0.75)', alignItems: 'center', justifyContent: 'center' },
  video: { minHeight: 110, borderRadius: radius.md, backgroundColor: colors.ink, flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  videoText: { fontSize: 17, fontWeight: '700', color: '#FFFFFF' },
  sending: { alignItems: 'center', gap: space.lg, paddingTop: 120 },
});
