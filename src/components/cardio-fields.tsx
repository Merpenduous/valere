import { useState } from 'react';
import { type KeyboardTypeOptions, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Button, Card, Chip, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { type CardioForm, cardioLabel, entrySummary, MACHINES, machineSpec, ownCardioName } from '@/lib/cardio';
import { isRunMachine } from '@/lib/run';
import type { CardioEntry, CardioMachine } from '@/lib/types';

// A treadmill can decline, so incline needs a minus sign. Android's number
// pads don't have one, so that field gets the full keyboard there.
const SIGNED_KEYBOARD: KeyboardTypeOptions = Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default';

type Props = {
  form: CardioForm;
  onChange(next: CardioForm): void;
  /** Shown as a tip, e.g. Val's cue from the plan. */
  cue?: string;
  /** What the plan asks for, e.g. "20 min · 2 mi". */
  goal?: string;
  /** The last entry on this machine, shown as "Last time". */
  last?: CardioEntry | null;
  /** Heading for the card, e.g. the name Val gave it in the plan. Defaults to the machine. */
  title?: string;
  onRemove?(): void;
  /** Offer only these machines, e.g. outside and the treadmill for a run. Defaults to all of them. */
  machines?: CardioMachine[];
  /** What it is was picked before this card, so it offers no machines, and changing it goes back there. */
  onSwitch?(): void;
  /** The button that does that, when it isn't "Did something else?". */
  switchLabel?: string;
};

/** One cardio entry: which machine, how long, and the numbers that machine shows. */
export function CardioFields({ form, onChange, cue, goal, last, title, onRemove, machines, onSwitch, switchLabel }: Props) {
  const spec = machineSpec(form.machine);
  // The plan says which machine, so its numbers come first and the other machines wait behind a tap.
  const [choosing, setChoosing] = useState(false);
  const showMachines = !onSwitch && ((goal === undefined && !ownCardioName(form)) || choosing);

  function pick(machine: CardioMachine) {
    if (machine === form.machine && !ownCardioName(form)) return;
    const next = machineSpec(machine);
    // Keep numbers that still make sense on the new machine. Distance only
    // carries over when the unit is the same (a rower counts meters).
    const values: CardioForm['values'] = {};
    for (const f of next.fields) {
      if (f.key === 'distance' && next.distanceUnit !== spec.distanceUnit) continue;
      const v = form.values[f.key];
      if (v !== undefined) values[f.key] = v;
    }
    // A logged run keeps its run details when it moves between outside and the treadmill.
    onChange({ machine, time: form.time, values, ...(form.run && isRunMachine(machine) ? { run: form.run } : {}) });
  }

  const [mins, secs = ''] = form.time.split(':');
  const setTime = (m: string, sec: string) => onChange({ ...form, time: sec ? `${m || '0'}:${sec}` : m });

  return (
    <Card>
      <View style={styles.head}>
        <Text style={[type.heading, { flex: 1 }]}>{title ?? cardioLabel(form)}</Text>
        {ownCardioName(form) ? null : <HowToLink machine={form.machine} name={title} cue={cue} />}
        {onRemove ? (
          <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove ${cardioLabel(form)}`} hitSlop={8}>
            <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Remove</Text>
          </Pressable>
        ) : null}
      </View>

      {showMachines ? (
        <View style={styles.chips} accessibilityLabel="Cardio machine">
          {MACHINES.filter((m) => !machines || machines.includes(m.id)).map((m) => (
            <Chip key={m.id} label={m.label} selected={m.id === form.machine && !ownCardioName(form)} onPress={() => pick(m.id)} />
          ))}
        </View>
      ) : null}

      {cue ? <Tip>{cue}</Tip> : null}
      {goal ? <Text style={type.small}>Plan: {goal}</Text> : null}
      {last ? <Text style={type.small}>Last time: {entrySummary(last, false)}</Text> : null}

      <View style={styles.grid}>
        <Field
          label="Time"
          unit="min"
          value={mins}
          placeholder="30"
          keyboard="number-pad"
          onChange={(t) => setTime(t.replace(/[^0-9]/g, ''), secs)}
          accessibilityLabel={`${cardioLabel(form)} time, minutes`}
        />
        <Field
          label="And seconds"
          unit="sec"
          value={secs}
          placeholder="0"
          keyboard="number-pad"
          onChange={(t) => setTime(mins, t.replace(/[^0-9]/g, '').slice(0, 2))}
          accessibilityLabel={`${cardioLabel(form)} time, extra seconds`}
        />
        {spec.fields.map((f) => (
          <Field
            key={f.key}
            label={f.label}
            unit={f.unit}
            value={form.values[f.key] ?? ''}
            placeholder="–"
            keyboard={f.integer ? 'number-pad' : f.min < 0 ? SIGNED_KEYBOARD : 'decimal-pad'}
            onChange={(t) =>
              onChange({ ...form, values: { ...form.values, [f.key]: t.replace(f.min < 0 ? /[^0-9.-]/g : /[^0-9.]/g, '') } })
            }
            accessibilityLabel={`${cardioLabel(form)} ${f.label.toLowerCase()}${f.unit ? ` in ${f.unit}` : ''}`}
          />
        ))}
      </View>
      <Text style={type.small}>{ownCardioName(form) || form.machine === 'outdoor' ? 'The time is all it needs. Anything else you skip is fine.' : 'Fill in what your machine shows. Anything you skip is fine.'}</Text>
      {showMachines ? null : <Button label={switchLabel ?? (ownCardioName(form) || onSwitch ? 'Did something else?' : 'Used a different machine?')} variant="ghost" onPress={onSwitch ?? (() => setChoosing(true))} style={{ minHeight: 44 }} />}
    </Card>
  );
}

/** A box for one number. It empties when tapped, with the number it had shown faintly, so a number filled in from last time is never typed onto. */
export function Field({
  label,
  unit,
  value,
  placeholder,
  keyboard,
  onChange,
  accessibilityLabel,
}: {
  label: string;
  unit: string;
  value: string;
  placeholder: string;
  keyboard: KeyboardTypeOptions;
  onChange(t: string): void;
  accessibilityLabel: string;
}) {
  // What is being typed. Null when nobody is typing, or nothing has been typed yet: leaving the box then changes nothing.
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  return (
    <View style={styles.field}>
      <Text style={type.label}>{label.toUpperCase()}</Text>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={typing && !text ? '' : value}
          onChangeText={(t) => {
            setText(t);
            onChange(t);
          }}
          onFocus={() => {
            setText('');
            setTyping(true);
          }}
          onBlur={() => setTyping(false)}
          onKeyPress={(e) => {
            // Backspace in the emptied box takes the number out for good.
            if (typing && !text && value && e.nativeEvent.key === 'Backspace') onChange('');
          }}
          keyboardType={keyboard}
          placeholder={typing && value ? value : placeholder}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={accessibilityLabel}
        />
        {unit ? <Text style={[type.small, styles.unit]}>{unit}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.sm },
  // Two to a row. minWidth 0 lets the inputs shrink to the column on narrow phones.
  field: { flexBasis: '45%', flexGrow: 1, minWidth: 0, gap: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
  unit: { minWidth: 28 },
});
