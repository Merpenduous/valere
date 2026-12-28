import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, type StyleProp, type ImageStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { Button, ProgressBar } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { clock, type FamilyMedia } from '@/lib/family';
import { mediaHeaders, mediaUrl, playVideo, shareMedia } from '@/lib/family-files';

import { big } from './text';

/** Opens a picture with the reader's own sign-in. A sign-in lasts an hour, so one that has run out is renewed once. */
function PrivateImage({ path, label, style, contentFit = 'cover' }: { path: string; label: string; style?: StyleProp<ImageStyle>; contentFit?: 'cover' | 'contain' }) {
  const [headers, setHeaders] = useState<Record<string, string> | null>(null);
  const [state, setState] = useState<'first' | 'renewed' | 'failed'>('first');

  useEffect(() => {
    let live = true;
    mediaHeaders().then(
      (h) => live && setHeaders(h),
      () => live && setState('failed'),
    );
    return () => {
      live = false;
    };
  }, []);

  if (state === 'failed') {
    return (
      <View style={[style, styles.missing]} accessible accessibilityLabel={`${label}. Could not be loaded.`}>
        <Icon name="photos" color={colors.muted} size={28} />
        <Text style={big.small}>Couldn’t load this picture</Text>
      </View>
    );
  }
  return (
    <Image
      source={headers ? { uri: mediaUrl(path), headers, cacheKey: path } : null}
      accessibilityLabel={label}
      contentFit={contentFit}
      cachePolicy="disk"
      transition={150}
      style={style}
      onError={() => {
        if (state !== 'first') {
          setState('failed');
          return;
        }
        setState('renewed');
        mediaHeaders(true).then(setHeaders, () => setState('failed'));
      }}
    />
  );
}

/** A post's pictures or video, as large as the card allows. */
export function PostMedia({ media, by }: { media: FamilyMedia[]; by: string }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!media.length) return null;
  if (media[0].kind === 'video') return <VideoTile video={media[0]} by={by} />;

  const one = media.length === 1;
  const ratio = Math.min(1.8, Math.max(0.8, media[0].width / Math.max(1, media[0].height)));
  const label = (i: number) => (one ? `Picture from ${by}` : `Picture ${i + 1} of ${media.length} from ${by}`);
  return (
    <View style={styles.grid}>
      {media.map((m, i) => (
        <Pressable key={m.path} accessibilityRole="imagebutton" accessibilityLabel={`${label(i)}. Tap to see it larger.`} onPress={() => setOpen(i)} style={one ? styles.one : styles.quarter}>
          <PrivateImage path={m.path} label={label(i)} style={[styles.photo, { aspectRatio: one ? ratio : 1 }]} />
        </Pressable>
      ))}
      {open !== null ? <Viewer media={media} start={open} label={label} onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

function Viewer({ media, start, label, onClose }: { media: FamilyMedia[]; start: number; label: (i: number) => string; onClose: () => void }) {
  const [at, setAt] = useState(start);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function share() {
    setSaving(true);
    setFailed(false);
    try {
      await shareMedia(media[at].path);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView style={styles.viewer}>
        <PrivateImage key={media[at].path} path={media[at].path} label={label(at)} style={styles.full} contentFit="contain" />
        {failed ? <Text style={[big.small, styles.onDark]}>That didn’t work. Check your signal and try again.</Text> : null}
        {media.length > 1 ? (
          <View style={styles.viewerRow}>
            <Button label="Previous" variant="outline" disabled={at === 0} onPress={() => setAt(at - 1)} style={styles.flex} />
            <Text style={[big.small, styles.onDark]}>
              {at + 1} of {media.length}
            </Text>
            <Button label="Next" variant="outline" disabled={at === media.length - 1} onPress={() => setAt(at + 1)} style={styles.flex} />
          </View>
        ) : null}
        <View style={styles.viewerRow}>
          <Button label="Save or share" variant="outline" loading={saving} accessibilityHint="Opens your phone’s menu to save, print or send this picture." onPress={share} style={styles.flex} />
          <Button label="Close" onPress={onClose} style={styles.flex} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

/** Loads the video when it is tapped, not before, so scrolling past costs nobody their data. Then plays it in the phone's own player. */
function VideoTile({ video, by }: { video: FamilyMedia; by: string }) {
  const [part, setPart] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const length = video.seconds ? clock(video.seconds) : null;

  async function play() {
    if (part !== null) return;
    setPart(0);
    setFailed(false);
    try {
      await playVideo(video.path, setPart);
    } catch {
      setFailed(true);
    } finally {
      setPart(null);
    }
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Play ${by}’s video${video.seconds ? `, ${video.seconds} seconds` : ''}`}
      accessibilityState={{ busy: part !== null }}
      onPress={play}
      style={({ pressed }) => [styles.video, pressed && { opacity: 0.85 }]}>
      <View style={styles.play}>
        <Icon name="play" color={colors.ink} size={34} />
      </View>
      <Text style={styles.videoText}>
        {failed ? 'That didn’t load. Tap to try again.' : part !== null ? 'Getting the video…' : `Tap to play${length ? ` · ${length}` : ''}`}
      </Text>
      {part !== null ? (
        <View style={styles.bar}>
          <ProgressBar value={part} />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  one: { width: '100%' },
  quarter: { flexBasis: '48%', flexGrow: 1 },
  photo: { width: '100%', borderRadius: radius.md, backgroundColor: colors.bg },
  missing: { alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.md },
  viewer: { flex: 1, backgroundColor: '#000000', padding: space.lg, gap: space.md },
  viewerRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  full: { flex: 1, width: '100%' },
  onDark: { color: '#FFFFFF', textAlign: 'center' },
  video: { minHeight: 200, borderRadius: radius.md, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.lg },
  play: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  videoText: { fontSize: 17, fontWeight: '700', color: '#FFFFFF', textAlign: 'center' },
  bar: { width: '70%' },
});
