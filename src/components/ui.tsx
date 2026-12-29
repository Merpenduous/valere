import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FeedbackButton } from '@/components/feedback-button';
import { Icon, type IconName } from '@/components/icon';
import { YouButton } from '@/components/you-button';
import { colors, radius, space, type } from '@/constants/theme';

type ScreenTab = { label: string; icon: IconName };

export function Screen({
  children,
  footer,
  scroll = true,
  tab,
  refresh,
}: {
  children: ReactNode;
  footer?: ReactNode;
  scroll?: boolean;
  /** On a bottom-tab screen, shows which tab you are on at the top, with the way to the You page beside it. */
  tab?: ScreenTab;
  /** Lets the person pull down to load the screen again. */
  refresh?: { refreshing: boolean; onRefresh: () => void };
}) {
  // The app draws edge to edge, so Android no longer resizes the window for the
  // keyboard. Pad the screen ourselves so focused fields and the footer stay visible.
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={[styles.topBar, tab && styles.topBarWithTab]}>
        {tab ? (
          <View style={styles.tabBadge} accessibilityLabel={`${tab.label} tab`}>
            <Icon name={tab.icon} size={14} color={colors.crest} />
            <Text style={styles.tabBadgeText}>{tab.label.toUpperCase()}</Text>
          </View>
        ) : null}
        <View style={styles.topActions}>
          {tab ? <YouButton /> : null}
          <FeedbackButton />
        </View>
      </View>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
        {scroll ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            refreshControl={refresh ? <RefreshControl {...refresh} tintColor={colors.blue} colors={[colors.blue]} /> : undefined}>
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.scroll, { flex: 1 }]}>{children}</View>
        )}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'outline' | 'ghost' | 'success' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
};

export function Button({ label, onPress, variant = 'primary', disabled, loading, icon, style, accessibilityHint }: ButtonProps) {
  const v = buttonVariants[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading }}
      accessibilityHint={accessibilityHint}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        v.container,
        (disabled || loading) && { backgroundColor: colors.disabled, borderColor: colors.disabled },
        pressed && { opacity: 0.85 },
        style,
      ]}>
      {loading ? <ActivityIndicator color={v.text.color} /> : icon}
      <Text style={[styles.buttonText, v.text]}>{label}</Text>
    </Pressable>
  );
}

const buttonVariants = {
  primary: { container: { backgroundColor: colors.blue, borderColor: colors.blue }, text: { color: '#FFFFFF' } },
  success: { container: { backgroundColor: colors.green, borderColor: colors.green }, text: { color: '#FFFFFF' } },
  outline: { container: { backgroundColor: colors.card, borderColor: colors.blue }, text: { color: colors.blue } },
  ghost: { container: { backgroundColor: 'transparent', borderColor: 'transparent' }, text: { color: colors.muted } },
  // Opens a question about deleting something. Quiet, so it is never the first thing to tap.
  danger: { container: { backgroundColor: 'transparent', borderColor: 'transparent' }, text: { color: colors.crest } },
} as const;

export function Card({ children, style, highlight }: { children: ReactNode; style?: StyleProp<ViewStyle>; highlight?: boolean }) {
  return <View style={[styles.card, highlight && { borderColor: colors.blue, borderWidth: 2 }, style]}>{children}</View>;
}

export function Chip({
  label,
  description,
  selected,
  onPress,
  style,
  accessibilityLabel,
  accessibilityHint,
}: {
  label: string;
  description?: string;
  selected: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  /** Read out in place of a label that is cut short to fit, like "Mo". */
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={[styles.chip, selected ? styles.chipOn : styles.chipOff, style]}>
      <Text style={styles.chipText}>{label}</Text>
      {description ? <Text style={type.small}>{description}</Text> : null}
    </Pressable>
  );
}

/** One big number with a word under it. `flat` is for tiles inside a card. Longer values are set smaller so they are never cut off. */
export function StatTile({ value, label, flat }: { value: string; label: string; flat?: boolean }) {
  return (
    <View style={[styles.tile, flat ? styles.tileFlat : styles.tileCard]} accessible accessibilityLabel={`${value} ${label}`}>
      {/* Words such as "no change" may take a second line on a narrow phone. A number stays on one, shrunk to fit. */}
      <Text
        style={[styles.tileValue, { fontSize: value.length <= 6 ? 20 : value.length <= 8 ? 17 : 14 }]}
        numberOfLines={/\d/.test(value) ? 1 : 2}
        adjustsFontSizeToFit
        minimumFontScale={0.6}>
        {value}
      </Text>
      <Text style={type.small}>{label}</Text>
    </View>
  );
}

export function CoachCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.coach} accessible accessibilityLabel={`${title}. ${typeof children === 'string' ? children : ''}`}>
      <Text style={styles.coachTitle}>✦ {title}</Text>
      <Text style={styles.coachBody}>{children}</Text>
    </View>
  );
}

export function Tip({ children }: { children: ReactNode }) {
  return (
    <View style={styles.tip}>
      <Text style={[type.body, { color: colors.blue, fontWeight: '700' }]}>✦</Text>
      <Text style={[type.body, { flex: 1 }]}>{children}</Text>
    </View>
  );
}

const AVATAR_COLORS = [colors.blue, colors.orange, colors.green, colors.ink];

export function Avatar({ name, size = 38, index = 0 }: { name: string; size?: number; index?: number }) {
  const bg = AVATAR_COLORS[index % AVATAR_COLORS.length];
  const fg = bg === colors.orange ? colors.ink : '#FFFFFF';
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: fg, fontWeight: '700', fontSize: size * 0.38 }}>{(name.trim()[0] ?? '?').toUpperCase()}</Text>
    </View>
  );
}

export function ProgressBar({ value, color = colors.blue }: { value: number; color?: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}>
      <View style={{ width: `${pct}%`, height: '100%', backgroundColor: color, borderRadius: 4 }} />
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
      <ActivityIndicator color={colors.blue} size="large" />
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <Text accessibilityRole="alert" style={[type.body, { color: '#B42318' }]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.bg },
  // Holds the You and feedback buttons; collapses to a sliver when the pill is hidden.
  topBar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: space.xl, paddingTop: space.sm },
  topBarWithTab: { justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  tabBadge: {
    // Gives way first when the phone is narrow or its text is set large.
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: colors.crestSoft,
    borderLeftWidth: 3,
    borderLeftColor: colors.crest,
  },
  tabBadgeText: { flexShrink: 1, fontSize: 11, fontWeight: '800', letterSpacing: 1.2, color: colors.crest },
  scroll: { padding: space.xl, paddingTop: space.lg, gap: space.lg, paddingBottom: space.xxl },
  footer: { paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.xl, backgroundColor: colors.bg, gap: space.sm },
  button: {
    minHeight: 54,
    borderRadius: 16,
    borderWidth: 2,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  buttonText: { flexShrink: 1, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  card: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  chip: { minHeight: 48, borderRadius: radius.md, borderWidth: 2, paddingHorizontal: space.md, paddingVertical: 10, justifyContent: 'center', gap: 2 },
  chipOn: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  chipOff: { borderColor: colors.line, backgroundColor: colors.card },
  chipText: { fontSize: 15, fontWeight: '600', color: colors.ink },
  tile: { flex: 1, minWidth: 0, padding: space.md, gap: 2, borderRadius: 14 },
  tileCard: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1 },
  tileFlat: { backgroundColor: colors.bg },
  tileValue: { lineHeight: 26, fontWeight: '700', color: colors.ink },
  coach: { backgroundColor: colors.ink, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  coachTitle: { color: colors.blueOnDark, fontSize: 13, fontWeight: '700' },
  coachBody: { color: '#E8ECF5', fontSize: 14, lineHeight: 21 },
  tip: { flexDirection: 'row', gap: space.sm, backgroundColor: colors.blueSoft, borderRadius: 12, padding: space.md },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' },
});
