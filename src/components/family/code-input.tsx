import { StyleSheet, Text, TextInput } from 'react-native';

import { colors } from '@/constants/theme';
import { cleanCode, showCode } from '@/lib/family';

import { big } from './text';

/** Where a code goes. Type it, or paste the whole message it came in. */
export function CodeInput({ label, code, onChange }: { label: string; code: string; onChange: (code: string) => void }) {
  return (
    <TextInput
      accessibilityLabel={label}
      value={showCode(code)}
      onChangeText={(t) => onChange(cleanCode(t))}
      autoCapitalize="characters"
      autoCorrect={false}
      autoComplete="off"
      spellCheck={false}
      placeholder="ABCD-EFGH-JKLM-NPQR"
      placeholderTextColor={colors.placeholder}
      style={[big.input, styles.code]}
    />
  );
}

/** A code to read out, copy or write down: large, and always over two lines, so it never breaks in an odd place. */
export function CodeText({ label, code }: { label: string; code: string }) {
  const shown = showCode(code);
  return (
    <Text style={styles.shown} selectable accessibilityLabel={`${label} ${code.split('').join(' ')}`}>
      {`${shown.slice(0, 10)}\n${shown.slice(10)}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  shown: { fontSize: 30, lineHeight: 40, fontWeight: '800', letterSpacing: 2, color: colors.ink, textAlign: 'center' },
  code: { fontSize: 20, fontWeight: '700', letterSpacing: 1 },
});
