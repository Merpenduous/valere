import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

type SymbolName = ComponentProps<typeof SymbolView>['name'];

const ICONS = {
  plan: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
  workout: { ios: 'dumbbell.fill', android: 'fitness_center', web: 'fitness_center' },
  progress: { ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' },
  partners: { ios: 'person.2.fill', android: 'group', web: 'group' },
  home: { ios: 'house.fill', android: 'home', web: 'home' },
  check: { ios: 'checkmark', android: 'check', web: 'check' },
  play: { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' },
  back: { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' },
} satisfies Record<string, SymbolName>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: ColorValue }) {
  return <SymbolView name={ICONS[name]} size={size} tintColor={color} />;
}
