import { StyleSheet, TextInput } from 'react-native';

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

const styles = StyleSheet.create({
  code: { fontSize: 20, fontWeight: '700', letterSpacing: 1 },
});
