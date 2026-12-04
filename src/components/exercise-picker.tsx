import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { colors, radius, space, type } from '@/constants/theme';
import { agoLabel, type ProgressEntry, searchEntries, SEARCH_FROM } from '@/lib/exercise-progress';

type Props = {
  /** Everything logged, most recently done first. */
  entries: ProgressEntry[];
  selectedId: string | null;
  onSelect(id: string): void;
  now: Date;
};

const KIND_NAMES: Record<ProgressEntry['kind'], string> = { weight: 'Strength', reps: 'Bodyweight', time: 'Timed hold', running: 'Running', cardio: 'Cardio' };

/**
 * The Progress tab's drop-down: shows the exercise being looked at, and opens
 * a sheet listing everything the person has logged, most recent first. The
 * sheet has a search box once the list is long.
 */
export function ExercisePicker({ entries, selectedId, onSelect, now }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = entries.find((e) => e.id === selectedId) ?? null;
  const shown = searchEntries(entries, query);
  const close = () => {
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Exercise: ${selected?.label ?? 'none'}`}
        accessibilityHint={`Opens the list of the ${entries.length} exercises you have logged, so you can look at another one.`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.trigger, pressed && { opacity: 0.85 }]}>
        <View style={styles.triggerText}>
          <Text style={type.label}>EXERCISE</Text>
          <Text style={type.title} numberOfLines={1}>
            {selected?.label ?? 'Choose an exercise'}
          </Text>
        </View>
        <View style={styles.caret}>
          <Icon name="down" color={colors.blue} size={24} />
        </View>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel="Close the exercise list" />
          <SafeAreaView edges={['bottom']} style={styles.sheet} accessibilityViewIsModal>
            <View style={styles.head}>
              <Text style={[type.title, { flex: 1 }]} accessibilityRole="header">
                Your exercises
              </Text>
              <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} style={styles.close}>
                <Icon name="close" color={colors.ink} size={20} />
              </Pressable>
            </View>
            <Text style={type.small}>Everything you have logged, most recent first.</Text>
            {entries.length > SEARCH_FROM ? (
              <TextInput
                style={styles.search}
                value={query}
                onChangeText={setQuery}
                placeholder="Search your exercises"
                placeholderTextColor={colors.placeholder}
                accessibilityLabel="Search your exercises"
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
              />
            ) : null}
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {shown.map((e) => {
                const on = e.id === selectedId;
                const when = agoLabel(e.lastAt, now);
                return (
                  <Pressable
                    key={e.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${e.label}, ${KIND_NAMES[e.kind]}. ${e.detail ? `${e.detail}. ` : ''}Last done ${when}.`}
                    onPress={() => {
                      onSelect(e.id);
                      close();
                    }}
                    style={({ pressed }) => [styles.row, on && styles.rowOn, pressed && { opacity: 0.6 }]}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[type.body, { fontWeight: '700' }]} numberOfLines={2}>
                        {e.label}
                      </Text>
                      <Text style={type.small} numberOfLines={1}>
                        {[e.detail, when].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    {on ? <Icon name="check" color={colors.blue} size={20} /> : null}
                  </Pressable>
                );
              })}
              {shown.length === 0 ? (
                <Text style={[type.small, { paddingVertical: space.lg }]}>Nothing you have logged matches “{query.trim()}”.</Text>
              ) : null}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    backgroundColor: colors.card,
    borderColor: colors.blue,
    borderWidth: 2,
    borderRadius: radius.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  triggerText: { flex: 1, minWidth: 0, gap: 2 },
  caret: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(14, 26, 43, 0.45)' },
  sheet: {
    maxHeight: '82%',
    minHeight: '55%',
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    gap: space.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  search: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
  list: { flexGrow: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingVertical: 10,
    paddingHorizontal: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  rowOn: { backgroundColor: colors.blueSoft, borderRadius: radius.sm },
});
