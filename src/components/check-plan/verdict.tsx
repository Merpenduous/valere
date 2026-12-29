import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import type { Checked } from '@/lib/plan-check';
import type { Verdict } from '@/lib/plan-facts';

/** The verdict itself is Valere's own words, so it can never be more than one of these. */
const SAYS: Record<Verdict, { title: string; back: string; ink: string }> = {
  fits: { title: 'Yes, it fits your goal', back: colors.greenSoft, ink: colors.green },
  nearly: { title: 'Nearly there', back: colors.blueSoft, ink: colors.blue },
  not_yet: { title: 'Not as it is', back: colors.crestSoft, ink: colors.crest },
  cannot_say: { title: 'Can’t say yet', back: colors.card, ink: colors.ink },
};

const INSTEAD: Record<NonNullable<Checked['instead']>, string> = {
  no_account: 'This is the quick check on your phone, which counts days, sets and cardio. With an account, Val reads the whole plan.',
  limit: 'Val has checked all the plans it can for you today, so this is the quick check on your phone. Ask again tomorrow for Val’s own.',
  unreachable: 'Val couldn’t be reached, so this is the quick check on your phone. It counts days, sets and cardio.',
};

type Props = {
  checked: Checked;
  /** Every difference in the changed week, a line each. Empty when there isn't one. */
  lines: string[];
  goal: string;
  /** Asks Val again. */
  onAgain(): void;
  /** Goes back to where the goal and the date are. */
  onTell(): void;
};

/** Val's answer: the verdict first, then why, then what to change. */
export function VerdictView({ checked, lines, goal, onAgain, onTell }: Props) {
  const { answer, instead } = checked;
  const says = SAYS[answer.verdict];
  const who = answer.by === 'val' ? 'Val' : 'the quick check';
  return (
    <>
      <View style={[styles.verdict, { backgroundColor: says.back, borderColor: says.ink }]} accessible accessibilityLiveRegion="polite" accessibilityLabel={`${says.title}. ${answer.headline}`}>
        <Text style={[type.label, { color: says.ink }]}>
          {answer.by === 'val' ? 'VAL SAYS' : 'QUICK CHECK SAYS'}
          {goal ? ` · ${goal.toUpperCase()}` : ''}
        </Text>
        <Text style={[type.display, { color: says.ink }]} accessibilityRole="header">
          {says.title}
        </Text>
        <Text style={[type.body, styles.headline]}>{answer.headline}</Text>
      </View>
      {instead ? (
        <Card>
          <Text style={type.body}>{INSTEAD[instead]}</Text>
          {instead === 'unreachable' ? <Button label="Ask Val again" variant="outline" onPress={onAgain} /> : null}
        </Card>
      ) : null}

      {answer.care.length ? (
        <Card style={styles.care}>
          <Text style={[type.heading, { color: colors.crest }]}>Take care</Text>
          <Lines lines={answer.care} mark="!" color={colors.crest} />
        </Card>
      ) : null}
      {answer.missing.length ? (
        <Card highlight>
          <Text style={type.heading}>{answer.by === 'val' ? 'Val needs to know' : 'What this check can’t tell'}</Text>
          <Lines lines={answer.missing} mark="?" color={colors.blue} />
          <Button label="Add it to my goal" variant="outline" onPress={onTell} />
        </Card>
      ) : null}
      {answer.good.length ? (
        <Card>
          <Text style={type.heading}>What works</Text>
          <Lines lines={answer.good} mark="✓" color={colors.green} />
        </Card>
      ) : null}
      {answer.gaps.length ? (
        <Card>
          <Text style={type.heading}>What it’s short of</Text>
          <Lines lines={answer.gaps} mark="–" color={colors.orange} />
        </Card>
      ) : null}
      {answer.changes.length ? (
        <Card>
          <Text style={type.heading}>What {who} would change</Text>
          {answer.changes.map((c, i) => (
            <View key={i} style={styles.line}>
              <Text style={[type.body, styles.mark, { color: colors.blue }]}>{i + 1}</Text>
              <View style={styles.text}>
                <Text style={[type.body, { fontWeight: '700' }]}>{c.what}</Text>
                {c.why ? <Text style={type.small}>{c.why}</Text> : null}
              </View>
            </View>
          ))}
          {lines.length ? <Exactly lines={lines} /> : null}
        </Card>
      ) : null}
      <Text style={type.small}>This is about the plan, and never a promise. Turning up, sleep and food count too. It isn’t medical advice.</Text>
    </>
  );
}

/** The changes as they would land on the week, worked out from the two plans. */
function Exactly({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: space.xs }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={({ pressed }) => [styles.toggle, pressed && { opacity: 0.6 }]}>
        <Text style={[type.body, styles.link]}>{open ? 'Hide the details' : 'See exactly what changes on your week'}</Text>
        <Icon name={open ? 'up' : 'down'} color={colors.blue} size={20} />
      </Pressable>
      {open
        ? lines.map((l) => (
            <Text key={l} style={type.small}>
              {l}
            </Text>
          ))
        : null}
    </View>
  );
}

function Lines({ lines, mark, color }: { lines: string[]; mark: string; color: string }) {
  return (
    <>
      {lines.map((l) => (
        <View key={l} style={styles.line}>
          <Text style={[type.body, styles.mark, { color }]} aria-hidden>
            {mark}
          </Text>
          <Text style={[type.body, styles.text]}>{l}</Text>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  verdict: { borderWidth: 2, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  headline: { fontSize: 16, lineHeight: 23 },
  care: { borderColor: colors.crest },
  line: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  mark: { width: 16, textAlign: 'center', fontWeight: '800' },
  text: { flex: 1, minWidth: 0 },
  toggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  link: { color: colors.blue, fontWeight: '700' },
});
