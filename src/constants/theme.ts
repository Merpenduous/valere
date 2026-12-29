// Valere design tokens. Colors match the approved clickable mockup.
export const colors = {
  bg: '#F4F6F8',
  card: '#FFFFFF',
  ink: '#0E1A2B',
  muted: '#5B6675',
  line: '#E1E5EB',
  blue: '#2F5BFF',
  blueSoft: '#EEF2FF',
  blueOnDark: '#B9C8FF',
  orange: '#FF7A3D',
  green: '#1F7A5A',
  greenSoft: '#E7F4EE',
  // Chart marks. Checked together for color blindness and against white; the green and orange above are too dull or too light for thin bars.
  chartGreen: '#0E8A5F',
  chartOrange: '#E8622A',
  // Easy, right, hard: one hue, light to dark.
  chartEasy: '#8FA6FF',
  chartHard: '#1B2F8F',
  disabled: '#C3CAD4',
  placeholder: '#9AA4B2',
  // Spartan crest red from the app icon; marks where you are (active tab).
  crest: '#A8231B',
  crestSoft: '#F7E6E4',
} as const;

export const radius = { sm: 10, md: 14, lg: 18 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;

export const type = {
  display: { fontSize: 28, fontWeight: '700' as const, letterSpacing: -0.5, color: colors.ink },
  title: { fontSize: 20, fontWeight: '700' as const, color: colors.ink },
  heading: { fontSize: 15, fontWeight: '700' as const, color: colors.ink },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  small: { fontSize: 13, lineHeight: 18, color: colors.muted },
  label: { fontSize: 12, fontWeight: '700' as const, color: colors.muted, letterSpacing: 0.4 },
};
