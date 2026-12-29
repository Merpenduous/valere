import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/icon';
import { colors, radius, space, type } from '@/constants/theme';
import { setLabel, typedAmount } from '@/lib/workout-flow';

type Row = { weightLb: number | null; reps: number; done: boolean };

type Props = {
  rows: Row[];
  /** The same sets last time, to show under the one being done. */
  last: { weightLb: number | null; reps: number }[];
  timed?: boolean;
  /** A move of their own that nobody has given a weight yet: the box says to type one instead of “Bodyweight”. */
  askWeight?: boolean;
  /** Whose sets these are, for screen readers, when more than one person is on the screen. */
  who?: string;
  /** Pounds the + and − buttons change a weight by. */
  step(weightLb: number): number;
  onWeight(at: number, weightLb: number): void;
  onReps(at: number, reps: number): void;
  onToggle(at: number): void;
};

/**
 * The sets of one exercise. The set being done is open, with big buttons for
 * its weight and reps, and a box to type either in. The others are one line
 * each: tap one to change it.
 */
export function SetList({ rows, last, timed, askWeight, who, step, onWeight, onReps, onToggle }: Props) {
  // A set opened by hand. Otherwise the first one still to do is open.
  const [picked, setPicked] = useState<number | null>(null);
  // The short version can take away the set that was open.
  const open = picked !== null && picked < rows.length ? picked : rows.findIndex((r) => !r.done);
  const name = (j: number) => `${who ? `${who} set` : 'Set'} ${j + 1}`;

  return (
    <View style={{ gap: space.sm }}>
      {rows.map((r, j) => {
        const prev = last[j];
        const tick = (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: r.done }}
            accessibilityLabel={`${name(j)} done`}
            accessibilityHint={r.done ? 'Tap again to take the tick back.' : undefined}
            onPress={() => {
              setPicked(null);
              onToggle(j);
            }}
            style={[styles.check, r.done ? styles.checkOn : styles.checkOff]}>
            <Icon name="check" color={r.done ? '#FFFFFF' : colors.placeholder} size={22} />
          </Pressable>
        );

        if (j !== open) {
          return (
            <View key={j} style={[styles.box, styles.line, r.done && styles.boxDone]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${name(j)}, ${setLabel(r, timed)}`}
                accessibilityHint="Opens this set so you can change it."
                onPress={() => setPicked(j)}
                style={styles.lineText}>
                <Text style={type.heading}>Set {j + 1}</Text>
                <Text style={[type.body, styles.shrink]}>{setLabel(r, timed)}</Text>
              </Pressable>
              {tick}
            </View>
          );
        }

        const pounds = r.weightLb;
        const jump = timed ? 5 : 1;
        return (
          <View key={j} style={[styles.box, styles.boxOpen, r.done && styles.boxDone]}>
            <View style={styles.line}>
              {/* Closes a set that was opened by hand, back to the one being done. */}
              <Pressable
                disabled={picked === null}
                accessibilityRole={picked === null ? undefined : 'button'}
                accessibilityHint={picked === null ? undefined : 'Closes this set.'}
                onPress={() => setPicked(null)}
                style={styles.openHead}>
                <Text style={type.heading}>Set {j + 1}</Text>
                {prev ? <Text style={type.small}>Last time: {setLabel(prev, timed)}</Text> : null}
              </Pressable>
              {tick}
            </View>
            {pounds === null ? (
              <Text style={type.small}>Bodyweight, no weight to add.</Text>
            ) : (
              <Stepper
                title="Weight (lb)"
                label={`${name(j)} weight in pounds`}
                kind="weight"
                value={pounds}
                display={pounds > 0 ? undefined : askWeight ? 'Type it' : 'Bodyweight'}
                onChange={(w) => onWeight(j, w)}
                onMinus={() => onWeight(j, Math.max(0, pounds - step(pounds)))}
                onPlus={() => onWeight(j, pounds + step(pounds))}
              />
            )}
            <Stepper
              title={timed ? 'Seconds' : 'Reps'}
              label={`${name(j)} ${timed ? 'seconds' : 'reps'}`}
              kind="count"
              value={r.reps}
              onChange={(n) => onReps(j, n)}
              onMinus={() => onReps(j, Math.max(0, r.reps - jump))}
              onPlus={() => onReps(j, r.reps + jump)}
            />
          </View>
        );
      })}
    </View>
  );
}

/** A number with a − and a +, and a box to type it in. */
export function Stepper({
  title,
  label,
  kind,
  value,
  display,
  onChange,
  onMinus,
  onPlus,
}: {
  title: string;
  label: string;
  kind: 'weight' | 'count';
  value: number;
  /** Shown instead of the number, e.g. "Bodyweight" for 0 lb. */
  display?: string;
  onChange(value: number): void;
  onMinus(): void;
  onPlus(): void;
}) {
  // What is being typed. Null when nobody is typing, so the box shows the real number.
  const [text, setText] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  /** The number before typing started, put back if everything typed is deleted again. */
  const before = useRef(value);

  function press(change: () => void) {
    setText(typing ? '' : null);
    change();
  }

  return (
    <View style={styles.stepper}>
      <Text style={[type.small, styles.stepTitle]}>{title}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Less, ${label}`} onPress={() => press(onMinus)} style={styles.stepBtn}>
        <Text style={styles.stepText}>−</Text>
      </Pressable>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint="Tap to type a number."
        placeholder={typing ? String(value) : undefined}
        placeholderTextColor={colors.placeholder}
        value={text ?? display ?? String(value)}
        onChangeText={(t) => {
          if (!text) before.current = value;
          setText(t);
          if (!t.trim()) return onChange(before.current);
          // Saved as it is typed, so ticking the set straight after typing keeps the new number.
          const n = typedAmount(t, kind);
          if (n !== null) onChange(n);
        }}
        onFocus={() => {
          // The box empties, with the number it had shown faintly, so what is typed is never added to it. Selecting the
          // number instead can happen a moment late and swallow the first digit. Leaving without typing changes nothing.
          setTyping(true);
          setText('');
        }}
        onBlur={() => {
          setTyping(false);
          setText(null);
        }}
        keyboardType={kind === 'weight' ? 'decimal-pad' : 'number-pad'}
        returnKeyType="done"
        maxLength={10}
        maxFontSizeMultiplier={display && text === null ? 1 : 1.3}
        style={[styles.number, typing && styles.numberOn, display && text === null ? styles.word : null]}
      />
      <Pressable accessibilityRole="button" accessibilityLabel={`More, ${label}`} onPress={() => press(onPlus)} style={styles.stepBtn}>
        <Text style={styles.stepText}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingLeft: space.md, paddingRight: 6, paddingVertical: 5 },
  boxOpen: { borderColor: colors.blue, gap: space.sm, paddingBottom: space.sm },
  boxDone: { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  lineText: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.md },
  shrink: { flexShrink: 1 },
  openHead: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center' },
  // The title gives way first, so both buttons stay full size on a 320 wide phone.
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepTitle: { flex: 1, minWidth: 0 },
  stepBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: 22, fontWeight: '700', color: colors.ink },
  // A box with an edge, so it is plain that a number can be typed in it.
  number: {
    width: 76,
    height: 44,
    padding: 0,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.disabled,
    backgroundColor: colors.card,
    textAlign: 'center',
    fontSize: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  numberOn: { borderColor: colors.blue },
  word: { fontSize: 11 },
  check: { width: 52, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.green },
  checkOff: { backgroundColor: colors.card, borderWidth: 2, borderColor: colors.line },
});
