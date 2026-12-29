import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Field } from '@/components/cardio-fields';
import { Icon } from '@/components/icon';
import { Button, Card, Chip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { MACHINES, machineSpec } from '@/lib/cardio';
import { exerciseKey } from '@/lib/exercise-progress';
import { MAX_OWN_NAME, sameName } from '@/lib/own-exercises';
import { DAY_NAMES } from '@/lib/plan';
import { hasDistance } from '@/lib/plan-cardio';
import { blankDay, blankItem, type DraftDay, type DraftItem, itemLine } from '@/lib/plan-draft';

const SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const digits = (t: string) => t.replace(/[^0-9]/g, '');
const decimals = (t: string) => t.replace(/[^0-9.,]/g, '');

type Props = {
  days: DraftDay[];
  /** What still needs an answer, by the id of the workout or the exercise. */
  problems: Map<string, string>;
  /** Names to offer while one is typed: what they have done, their own, then Valere's. */
  names: string[];
  blackouts: number[];
  onChange(days: DraftDay[]): void;
};

/** The workouts someone put in. Everything can be changed, and what is missing is said where it goes. */
export function WeekEditor({ days, problems, names, blackouts, onChange }: Props) {
  // The exercise being changed. One at a time, so the page stays short.
  const [open, setOpen] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const free = [0, 1, 2, 3, 4, 5, 6].filter((d) => !days.some((x) => x.day === d));

  const put = (next: DraftDay[]) => onChange([...next].sort((a, b) => a.day - b.day));
  const setDay = (id: string, change: Partial<DraftDay>) => put(days.map((d) => (d.id === id ? { ...d, ...change } : d)));
  const setItem = (day: DraftDay, id: string, change: Partial<DraftItem>) => setDay(day.id, { items: day.items.map((i) => (i.id === id ? { ...i, ...change } : i)) });

  /** Onto a free day, or trading places with the workout that is there. */
  function moveTo(day: DraftDay, to: number) {
    put(days.map((d) => (d.id === day.id ? { ...d, day: to } : d.day === to ? { ...d, day: day.day } : d)));
    setMoving(null);
  }

  function add(day: DraftDay, kind: DraftItem['kind']) {
    const item = blankItem(kind, '', kind === 'cardio' ? 'treadmill' : 'other');
    const named = kind === 'cardio' ? { ...item, name: machineSpec('treadmill').label } : item;
    setDay(day.id, { items: [...day.items, named] });
    setOpen(item.id);
  }

  function addDay() {
    const open_ = free.filter((d) => !blackouts.includes(d));
    const day = blankDay((open_.length ? open_ : free)[0]);
    const item = blankItem('weights');
    put([...days, { ...day, items: [item] }]);
    setOpen(item.id);
  }

  return (
    <>
      {days.map((day) => {
        const problem = problems.get(day.id);
        return (
          <Card key={day.id}>
            <View style={styles.head}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${DAY_NAMES[day.day]}. Change the day`}
                accessibilityState={{ expanded: moving === day.id }}
                onPress={() => setMoving(moving === day.id ? null : day.id)}
                hitSlop={8}
                style={({ pressed }) => [styles.dayName, pressed && { opacity: 0.6 }]}>
                <Text style={[type.label, { color: colors.blue }]}>{DAY_NAMES[day.day].toUpperCase()}</Text>
                <Icon name="down" color={colors.blue} size={18} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Take ${DAY_NAMES[day.day]}’s workout off`} hitSlop={8} onPress={() => put(days.filter((d) => d.id !== day.id))} style={styles.off}>
                <Icon name="close" color={colors.muted} size={18} />
              </Pressable>
            </View>
            {moving === day.id ? (
              <View style={styles.week}>
                {SHORT.map((letter, i) => (
                  <Pressable
                    key={i}
                    accessibilityRole="button"
                    accessibilityLabel={`${DAY_NAMES[i]}${blackouts.includes(i) ? ', blacked out' : days.some((d) => d.day === i && d.id !== day.id) ? ', trades places' : ''}`}
                    accessibilityState={{ selected: i === day.day, disabled: blackouts.includes(i) }}
                    disabled={blackouts.includes(i)}
                    onPress={() => moveTo(day, i)}
                    style={[styles.dot, i === day.day && styles.dotOn, blackouts.includes(i) && { opacity: 0.3 }]}>
                    <Text style={[styles.letter, i === day.day && { color: '#FFFFFF' }]}>{letter}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <TextInput
              accessibilityLabel={`Name of ${DAY_NAMES[day.day]}’s workout`}
              value={day.title}
              onChangeText={(title) => setDay(day.id, { title })}
              placeholder="Name it, if you like"
              placeholderTextColor={colors.placeholder}
              maxLength={60}
              style={styles.title}
            />
            {problem ? <Text style={styles.problem}>{problem}</Text> : null}
            {day.items.map((item) =>
              open === item.id ? (
                <ItemEditor
                  key={item.id}
                  item={item}
                  names={names}
                  problem={problems.get(item.id) ?? null}
                  onChange={(change) => setItem(day, item.id, change)}
                  onDone={() => setOpen(null)}
                  onRemove={() => {
                    setDay(day.id, { items: day.items.filter((i) => i.id !== item.id) });
                    setOpen(null);
                  }}
                />
              ) : (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name || 'No name'}, ${itemLine(item)}. ${problems.get(item.id) ?? ''} Change it`}
                  onPress={() => setOpen(item.id)}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
                  <View style={styles.rowText}>
                    <Text style={[type.body, { fontWeight: '600' }]}>{item.name || 'No name yet'}</Text>
                    <Text style={type.small}>{[itemLine(item), item.note].filter(Boolean).join(' · ')}</Text>
                    {problems.has(item.id) ? <Text style={styles.problem}>{problems.get(item.id)}</Text> : null}
                  </View>
                  <Text style={[type.small, styles.link]}>{problems.has(item.id) ? 'Fill in' : 'Edit'}</Text>
                </Pressable>
              ),
            )}
            <View style={styles.adds}>
              <Add label="Exercise" onPress={() => add(day, 'weights')} day={DAY_NAMES[day.day]} />
              <Add label="Cardio" onPress={() => add(day, 'cardio')} day={DAY_NAMES[day.day]} />
            </View>
          </Card>
        );
      })}
      {free.length ? <Button label="Add a workout" variant="outline" icon={<Icon name="plus" color={colors.blue} size={18} />} onPress={addDay} /> : null}
    </>
  );
}

function Add({ label, day, onPress }: { label: string; day: string; onPress(): void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Add ${label.toLowerCase()} to ${day}`} onPress={onPress} style={({ pressed }) => [styles.add, pressed && { opacity: 0.6 }]}>
      <Icon name="plus" color={colors.blue} size={18} />
      <Text style={[type.body, styles.link]}>{label}</Text>
    </Pressable>
  );
}

const MOST_NAMES = 5;

type ItemProps = {
  item: DraftItem;
  names: string[];
  problem: string | null;
  onChange(change: Partial<DraftItem>): void;
  onDone(): void;
  onRemove(): void;
};

function ItemEditor({ item, names, problem, onChange, onDone, onRemove }: ItemProps) {
  const [typing, setTyping] = useState(false);
  const cardio = item.kind === 'cardio';
  const found = useMemo(() => {
    const typed = exerciseKey(item.name);
    if (cardio || !typing || typed.length < 2) return [];
    const words = typed.split(' ');
    return names.filter((n) => !sameName(n, item.name) && words.every((w) => exerciseKey(n).split(' ').some((x) => x.startsWith(w)))).slice(0, MOST_NAMES);
  }, [cardio, typing, item.name, names]);
  const spec = machineSpec(item.machine);

  return (
    <View style={styles.editor}>
      {cardio ? (
        <View style={styles.chips}>
          {MACHINES.map((m) => (
            <Chip
              key={m.id}
              label={m.label}
              selected={item.machine === m.id}
              onPress={() =>
                onChange({
                  machine: m.id,
                  // A name of their own stays. One that was only the machine's follows the machine.
                  ...(!item.name.trim() || MACHINES.some((x) => sameName(x.label, item.name)) ? { name: m.label } : {}),
                  ...(!hasDistance(m.id) || machineSpec(m.id).distanceUnit !== spec.distanceUnit ? { distance: '' } : {}),
                })
              }
            />
          ))}
        </View>
      ) : null}
      <TextInput
        accessibilityLabel="Name of the exercise"
        value={item.name}
        onChangeText={(name) => onChange({ name })}
        onFocus={() => setTyping(true)}
        maxLength={MAX_OWN_NAME}
        placeholder={cardio ? 'e.g. Easy ride' : 'e.g. Goblet squat'}
        placeholderTextColor={colors.placeholder}
        returnKeyType="done"
        autoFocus={!item.name}
        style={styles.input}
      />
      {found.length ? (
        <View accessibilityLabel="Exercises with that name">
          {found.map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              onPress={() => {
                onChange({ name: n });
                setTyping(false);
              }}
              style={({ pressed }) => [styles.found, pressed && { opacity: 0.6 }]}>
              <Text style={[type.body, { color: colors.blue }]}>{n}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {cardio ? (
        <View style={styles.fields}>
          <Field label="Time" unit="min" value={item.minutes} placeholder="20" keyboard="number-pad" onChange={(t) => onChange({ minutes: digits(t) })} accessibilityLabel="Time in minutes" />
          {hasDistance(item.machine) ? (
            <Field label="Or distance" unit={spec.distanceUnit} value={item.distance} placeholder="–" keyboard="decimal-pad" onChange={(t) => onChange({ distance: decimals(t) })} accessibilityLabel={`Distance in ${spec.distanceUnit}`} />
          ) : null}
        </View>
      ) : (
        <>
          <View style={styles.fields}>
            <Field label="Sets" unit="" value={item.sets} placeholder="–" keyboard="number-pad" onChange={(t) => onChange({ sets: digits(t) })} accessibilityLabel="Sets" />
            <Field label={item.timed ? 'Seconds' : 'Reps'} unit="" value={item.reps} placeholder="–" keyboard="number-pad" onChange={(t) => onChange({ reps: digits(t) })} accessibilityLabel={item.timed ? 'Seconds' : 'Reps'} />
            <Field label="Weight, if any" unit="lb" value={item.weight} placeholder="–" keyboard="decimal-pad" onChange={(t) => onChange({ weight: decimals(t) })} accessibilityLabel="Weight in pounds" />
          </View>
          <View style={styles.chips}>
            <Chip label="Counted in reps" selected={!item.timed} onPress={() => onChange({ timed: false })} />
            <Chip label="Held for seconds" selected={item.timed} onPress={() => onChange({ timed: true })} />
          </View>
        </>
      )}
      {item.note ? <Text style={type.small}>{item.note}</Text> : null}
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      <View style={styles.fields}>
        <Button label="Done" variant="outline" onPress={onDone} style={styles.half} />
        <Button label="Take it out" variant="ghost" onPress={onRemove} style={styles.half} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dayName: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 2 },
  off: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row', gap: 6 },
  dot: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.line },
  dotOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  letter: { fontWeight: '700', color: colors.ink },
  title: { ...type.title, minHeight: 40, paddingVertical: 4, paddingHorizontal: 0 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  link: { color: colors.blue, fontWeight: '700' },
  problem: { ...type.small, color: colors.crest, fontWeight: '600' },
  adds: { flexDirection: 'row', gap: space.xl, borderTopWidth: 1, borderTopColor: colors.line },
  add: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  editor: { gap: space.md, paddingVertical: space.md, borderTopWidth: 1, borderTopColor: colors.line },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  half: { flex: 1 },
  found: { minHeight: 40, justifyContent: 'center', paddingHorizontal: space.md },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, fontSize: 16, backgroundColor: colors.bg, color: colors.ink },
});
