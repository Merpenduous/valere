import { Text } from 'react-native';

import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui';
import { type } from '@/constants/theme';
import type { TypeSuggestion } from '@/lib/cardio-type';

type Props = {
  ask: TypeSuggestion;
  /** Something the change would do that they should know first. */
  note?: string;
  onYes(): void;
  onNo(): void;
  onClose(): void;
};

/** Asked on the way to saving, when the pace doesn't fit what it was called. Either answer saves it; closing goes back to the numbers. */
export function TypeCheck({ ask, note, onYes, onNo, onClose }: Props) {
  return (
    <Sheet title={ask.title} onClose={onClose}>
      <Text style={type.body}>{ask.why}</Text>
      {note ? <Text style={type.body}>{note}</Text> : null}
      <Button label={ask.yes} onPress={onYes} />
      <Button label={ask.no} variant="outline" onPress={onNo} />
    </Sheet>
  );
}
