import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

type SymbolName = ComponentProps<typeof SymbolView>['name'];

const ICONS = {
  plan: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
  workout: { ios: 'dumbbell.fill', android: 'fitness_center', web: 'fitness_center' },
  progress: { ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' },
  partners: { ios: 'person.2.fill', android: 'group', web: 'group' },
  you: { ios: 'person.crop.circle.fill', android: 'account_circle', web: 'account_circle' },
  home: { ios: 'house.fill', android: 'home', web: 'home' },
  check: { ios: 'checkmark', android: 'check', web: 'check' },
  play: { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' },
  feedback: { ios: 'bubble.left.and.bubble.right.fill', android: 'forum', web: 'forum' },
  up: { ios: 'arrowtriangle.up.fill', android: 'arrow_drop_up', web: 'arrow_drop_up' },
  down: { ios: 'arrowtriangle.down.fill', android: 'arrow_drop_down', web: 'arrow_drop_down' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  back: { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' },
  left: { ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' },
  right: { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' },
  swap: { ios: 'arrow.triangle.2.circlepath', android: 'refresh', web: 'refresh' },
  camera: { ios: 'camera.fill', android: 'photo_camera', web: 'photo_camera' },
  barcode: { ios: 'barcode', android: 'barcode', web: 'barcode' },
  qr: { ios: 'qrcode', android: 'qr_code_2', web: 'qr_code_2' },
  scan: { ios: 'qrcode.viewfinder', android: 'qr_code_scanner', web: 'qr_code_scanner' },
  close: { ios: 'xmark', android: 'close', web: 'close' },
  family: { ios: 'heart.fill', android: 'favorite', web: 'favorite' },
  photos: { ios: 'photo.fill', android: 'photo_library', web: 'photo_library' },
  video: { ios: 'video.fill', android: 'videocam', web: 'videocam' },
  write: { ios: 'pencil', android: 'edit', web: 'edit' },
  comment: { ios: 'bubble.left.fill', android: 'chat_bubble', web: 'chat_bubble' },
  more: { ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' },
  lock: { ios: 'lock.fill', android: 'lock', web: 'lock' },
  info: { ios: 'info.circle', android: 'info', web: 'info' },
} satisfies Record<string, SymbolName>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: ColorValue }) {
  return <SymbolView name={ICONS[name]} size={size} tintColor={color} />;
}
