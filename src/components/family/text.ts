import { colors } from '@/constants/theme';

/** Larger words than the rest of Valere: this part is for grandparents too. */
export const big = {
  name: { fontSize: 17, lineHeight: 22, fontWeight: '700' as const, color: colors.ink },
  body: { fontSize: 18, lineHeight: 26, color: colors.ink },
  small: { fontSize: 15, lineHeight: 21, color: colors.muted },
  link: { fontSize: 16, lineHeight: 22, fontWeight: '700' as const, color: colors.blue },
  input: {
    minHeight: 54,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 18,
    backgroundColor: colors.card,
    color: colors.ink,
  },
} as const;
