import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Card, Chip, ErrorText } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { parseBirthYear } from '@/lib/coach';
import { feetAndInches, heightFrom } from '@/lib/scale-body';
import type { ScaleProfile } from '@/lib/scale-profile';

/** Height, sex and, if Valere doesn't have it, birth year: what the scale and the body fat formula need. */
export function ScaleSetup({
  profile,
  needsYear,
  onSave,
  onCancel,
}: {
  profile: ScaleProfile | null;
  needsYear: boolean;
  onSave(p: ScaleProfile): Promise<void>;
  onCancel?(): void;
}) {
  const start = profile ? feetAndInches(profile.heightCm) : { feet: '', inches: '' };
  const [feet, setFeet] = useState(start.feet);
  const [inches, setInches] = useState(start.inches);
  const [male, setMale] = useState<boolean | null>(profile?.male ?? null);
  const [year, setYear] = useState(profile?.birthYear ? String(profile.birthYear) : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const heightCm = heightFrom(feet, inches);
    const birthYear = needsYear ? parseBirthYear(year) : null;
    if (heightCm === null) return setError('Enter your height, like 5 feet 6 inches.');
    if (male === null) return setError('Pick male or female, for the body fat formula.');
    if (needsYear && birthYear === null) return setError('Enter a four-digit birth year, like 1985.');
    setSaving(true);
    setError(null);
    try {
      await onSave({ male, heightCm, ...(birthYear !== null ? { birthYear } : {}) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setSaving(false);
    }
  }

  return (
    <Card>
      <Text style={type.heading}>About you, for the scale</Text>
      <Text style={type.small}>The scale asks for these before it measures body fat. Only you can see them, even if you share your health data with a group.</Text>
      <View style={styles.row}>
        <Field label="Height, feet" value={feet} onChange={setFeet} placeholder="5" />
        <Field label="Inches" value={inches} onChange={setInches} placeholder="6" />
      </View>
      <Text style={type.label}>BODY FAT FORMULA</Text>
      <View style={styles.row}>
        <Chip label="Female" selected={male === false} onPress={() => setMale(false)} style={styles.half} />
        <Chip label="Male" selected={male === true} onPress={() => setMale(true)} style={styles.half} />
      </View>
      {needsYear ? <Field label="Birth year" value={year} onChange={setYear} placeholder="1985" /> : null}
      <ErrorText>{error}</ErrorText>
      <Button label="Save" loading={saving} onPress={save} />
      {onCancel ? <Button label="Cancel" variant="ghost" disabled={saving} onPress={onCancel} /> : null}
    </Card>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange(t: string): void; placeholder: string }) {
  return (
    <View style={styles.half}>
      <Text style={type.label}>{label.toUpperCase()}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={(t) => onChange(t.replace(/[^0-9.,]/g, '').slice(0, 4))}
        placeholder={placeholder}
        placeholderTextColor={colors.placeholder}
        keyboardType="numeric"
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.md },
  half: { flex: 1, minWidth: 0, gap: 4 },
  input: {
    minHeight: 48,
    minWidth: 0,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    fontSize: 16,
    backgroundColor: colors.bg,
    color: colors.ink,
  },
});
