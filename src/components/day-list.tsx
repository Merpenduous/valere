import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, ErrorText } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { cardioLabel, entrySummary, minutesLabel, planCardioDetail, planCardioLabel, planGoal } from '@/lib/cardio';
import { confirmDestructive } from '@/lib/confirm';
import {
  allDayLogs,
  cardioEntriesOf,
  cardioLogged,
  clearDayLog,
  dayLogsFor,
  findMove,
  howMuch,
  mineFor,
  mineToSave,
  mineUnsaved,
  saveDayLog,
  theirsToSave,
  type ToSave,
} from '@/lib/day-log';
import { warmUpLine } from '@/lib/first-day';
import { startWith } from '@/lib/last-time';
import { DAY_NAMES, isRunOnlyDay } from '@/lib/plan';
import { cardioInOrder, extraCardio } from '@/lib/plan-cardio';
import { type DayParts, hasRun, runIndex, runRoute, runRowLabel } from '@/lib/run-plan';
import { runLabel } from '@/lib/run-program';
import { dateKey } from '@/lib/sleep';
import type { DayPage } from '@/lib/today';
import type { TodayData } from '@/lib/today-data';
import type { PlanDay } from '@/lib/types';
import { clearDraft } from '@/lib/workout-draft';
import { isAdded, setsDone, startFlow } from '@/lib/workout-flow';

type Props = {
  page: DayPage;
  day: PlanDay;
  data: TodayData;
  /** What was logged for the day this week. */
  parts: DayParts;
  /** The day was done earlier this week, on another date. */
  doneOn: string | null;
  runPaused: boolean;
  /** Put this workout on today. Left out when today already has one. */
  onToday?(): void;
  /** Take a workout put here by hand off again. */
  onRemove?(): void;
  /** Something was saved or thrown away: load the screen again. */
  onChanged(): void;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The exercises of one day. Today's open to log: tap one for its sets, weight
 * and reps. A later day's open to look at.
 */
export function DayList({ page, day, data, parts, doneOn, runPaused, onToday, onRemove, onChanged }: Props) {
  const store = useStore();
  const me = store.userId;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const now = new Date();
  const isToday = page.ahead === 0;
  const loadFor = startWith(data.sessions, data.coach);
  // Read from the phone each time it is drawn, so coming back from an exercise shows what was ticked.
  const logs = isToday ? dayLogsFor(allDayLogs(me), day.id, dateKey(now)) : [];
  const mine = isToday ? mineFor(day, me, data.sessions, now, loadFor) : null;
  const myLog = logs.find((l) => l.userId === me) ?? null;
  const theirs = logs.filter((l) => l.userId !== me);
  const flow = mine?.flow ?? startFlow(day, loadFor);
  const base = mine?.base ?? null;

  const mySets = mine && mineUnsaved(mine);
  const waiting = [...(mySets || myLog?.unsaved ? [{ name: 'you', again: base !== null, sets: mySets ? setsDone(flow) : 0, cardio: cardioEntriesOf(myLog).length }] : []), ...theirs.filter((l) => l.unsaved).map((l) => ({ name: l.name, again: l.again === true, sets: l.flow ? setsDone(l.flow) : 0, cardio: cardioEntriesOf(l).length }))];

  const moves = flow.items.map((item) => ({ item, done: item.rows.filter((r) => r.done).length }));
  const cardio = (day.cardio ?? []).map((c, i) => ({ c, i, entry: isToday && !c.run ? cardioLogged(day, i, myLog, base) : null, tick: c.run ? (parts.runs[runIndex(day, i)] ?? 'open') : null }));
  // Cardio done today that the plan didn't ask for.
  const extras = isToday ? extraCardio(day, myLog, base) : [];
  // Someone else's cardio for today that you have none of: still a row, so it can be opened again.
  const theirExtras = isToday
    ? [...new Set(theirs.flatMap((l) => extraCardio(day, l, null).flatMap((x) => (x.index === null ? [] : [x.index]))))].filter((i) => !extras.some((x) => x.index === i))
    : [];
  const allDone = moves.every((m) => m.done >= m.item.rows.length) && cardio.every((x) => x.entry !== null || x.tick === 'done');
  const some = moves.some((m) => m.done > 0) || cardio.some((x) => x.entry !== null || (x.tick !== null && x.tick !== 'open')) || extras.length > 0;
  const count = moves.filter((m) => m.done >= m.item.rows.length).length + cardio.filter((x) => x.entry !== null || x.tick === 'done').length + extras.length;
  const total = moves.length + cardio.length + extras.length;
  const state = !isToday ? '' : doneOn && !some ? ` · DONE ${doneOn.toUpperCase()}` : allDone ? ' · DONE' : count ? ` · ${count} OF ${total} DONE` : some ? ' · STARTED' : '';
  const lifts = day.exercises.length > 0;
  const warmUp = isToday && !some && !doneOn ? warmUpLine(day, data.profile?.answers?.equipment) : null;

  const open = (params: Record<string, string>) =>
    router.push({ pathname: '/exercise', params: { day: day.id, ...params, ...(isToday ? {} : { look: '1' }) } });

  async function finish() {
    const at = new Date().toISOString();
    const list: ToSave[] = [];
    if (mine && (mySets || myLog?.unsaved)) {
      const own = mineToSave(day, me, mine, myLog, at);
      if (own) list.push(own);
    }
    for (const log of theirs) {
      const t = log.unsaved ? theirsToSave(log, me, at) : null;
      if (t) list.push(t);
    }
    if (!list.length) {
      setError('Tick off at least one set first. To delete a workout you saved, go to You, then Workout history.');
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(null);
    // One save per person: one failing doesn't undo the others, and the same ids are used when it is tried again.
    const results = await Promise.allSettled(list.map((s) => (s.change ? store.updateSession(s.session) : store.saveSession(s.session))));
    const failed: string[] = [];
    let own: string | null = null;
    list.forEach((s, i) => {
      if (results[i].status === 'rejected') {
        failed.push(s.name === 'You' ? 'you' : s.name);
        return;
      }
      if (s.session.userId === me) {
        own = s.session.id;
        clearDraft(me, me, day.id);
        clearDayLog(me, me, day.id);
      } else if (s.log) saveDayLog(me, { ...s.log, unsaved: false, again: true });
    });
    setSaving(false);
    const names = list.filter((s, i) => results[i].status === 'fulfilled' && s.session.userId !== me).map((s) => s.name);
    if (failed.length) {
      setError(
        `Couldn’t save for ${failed.join(' and ')}. ${failed.length < list.length ? 'The rest is saved. ' : ''}Check your signal and try again.${failed.some((n) => n !== 'you') ? ' If it keeps failing, they may have turned off “Let them log for me”.' : ''}`,
      );
      onChanged();
      return;
    }
    if (names.length) setSaved(`Saved to ${names.map((n) => `${n}’s`).join(' and ')} history.`);
    if (own) router.push({ pathname: '/finish', params: { session: own } });
    else onChanged();
  }

  async function discard() {
    const words = waiting.map((w) => (w.name === 'you' ? 'yours' : `${w.name}’s`)).join(' and ');
    if (!(await confirmDestructive('Throw these away?', `What you ticked here and didn’t save (${words}) will be gone.`, 'Throw away'))) return;
    if (mySets) clearDraft(me, me, day.id);
    if (myLog?.unsaved) clearDayLog(me, me, day.id);
    for (const log of theirs) if (log.unsaved) clearDayLog(me, log.userId, day.id);
    setError(null);
    onChanged();
  }

  const startRun = () => router.push(runRoute(day.id));

  const order = cardioInOrder(day);
  const cardioRow = (at: number) => {
    const { c, i, entry, tick } = cardio[at];
    const others = theirs.filter((l) => cardioLogged(day, i, l, null) !== null).map((l) => l.name);
    const progress = [...(entry ? [`Done, ${entrySummary(entry, false)}`] : tick === 'done' ? ['Done'] : tick === 'started' ? ['Part of it logged'] : []), ...others.map((n) => `${n} did it`)].join(' · ');
    return (
      <Row
        key={`cardio-${i}`}
        tick={isToday ? (entry || tick === 'done' ? 'all' : tick === 'started' ? 'some' : 'none') : null}
        name={c.run ? runLabel(c.run) : c.name}
        right={planGoal(c)}
        sub={c.run ? runRowLabel(c) : planCardioDetail(c)}
        progress={progress}
        spoken={`${c.run ? runLabel(c.run) : c.name}, ${c.run ? runRowLabel(c) : planCardioLabel(c)}${progress ? `, ${progress}` : ''}`}
        hint={c.run ? 'Opens the run.' : 'Opens its time and numbers.'}
        onPress={() => (c.run && isToday ? startRun() : open({ cardio: String(i) }))}
      />
    );
  };

  return (
    <Card highlight={isToday && !allDone && !doneOn}>
      <Text style={[type.label, { color: colors.blue }]}>
        {page.extra ? 'ADDED BY YOU' : DAY_NAMES[day.dayOfWeek].toUpperCase()}
        {state}
      </Text>
      <Text style={type.title}>{day.title}</Text>
      {warmUp ? <Text style={type.small}>{warmUp}</Text> : null}

      {order.before.map(({ i }) => cardioRow(i))}
      {moves.map(({ item, done }, i) => {
        const { exercise: e, rows } = item;
        const amount = `${rows.length} × ${rows.find((r) => !r.done)?.reps ?? rows[0].reps}${e.timed ? ' sec' : ''}`;
        const weight = (rows.find((r) => !r.done) ?? rows[rows.length - 1]).weightLb;
        const others = theirs.flatMap((l) => {
          const row = l.flow?.items[findMove(l.flow, { name: e.name, slot: item.slot })];
          const n = row?.rows.filter((r) => r.done).length ?? 0;
          return n && row ? [`${l.name} ${n} of ${row.rows.length}`] : [];
        });
        const progress = [...(done ? [`${others.length ? 'You ' : ''}${done} of ${rows.length}`] : []), ...others].join(' · ');
        return (
          <Row
            key={`${i}-${e.name}`}
            tick={isToday ? (done >= rows.length ? 'all' : done ? 'some' : 'none') : null}
            name={e.name}
            right={amount}
            sub={`${weight ? `${weight} lb` : weight === 0 && e.own ? 'Your exercise' : 'Bodyweight'}${isAdded(item) ? ' · Added today' : ''}`}
            progress={progress}
            spoken={`${e.name}, ${plural(rows.length, 'set')} of ${rows[0].reps}${e.timed ? ' seconds' : ''}, ${weight ? `${weight} pounds` : 'bodyweight'}${progress ? `, ${progress} sets done` : ''}`}
            hint={isToday ? 'Opens its sets, weight and reps.' : 'Shows what to expect.'}
            onPress={() => open({ name: e.name, slot: String(item.slot) })}
          />
        );
      })}

      {order.after.map(({ i }) => cardioRow(i))}

      {extras.map(({ index, entry }, n) => (
        <Row
          key={`extra-${n}`}
          tick="all"
          name={cardioLabel(entry)}
          right={minutesLabel(entry.durationSec)}
          sub="Added today"
          progress={['Done, ' + entrySummary(entry, false), ...theirs.filter((l) => index !== null && cardioLogged(day, index, l, null) !== null).map((l) => `${l.name} did it`)].join(' · ')}
          spoken={`${cardioLabel(entry)}, added today, ${entrySummary(entry, false)}`}
          hint="Opens its time and numbers."
          onPress={() => (index !== null ? open({ cardio: String(index) }) : base && router.push({ pathname: '/session/[id]', params: { id: base.id } }))}
        />
      ))}
      {theirExtras.map((index) => {
        const who = theirs.filter((l) => cardioLogged(day, index, l, null) !== null);
        const entry = cardioLogged(day, index, who[0], null)!;
        const names = who.map((l) => `${l.name} did it`).join(' · ');
        return (
          <Row
            key={`theirs-${index}`}
            tick="none"
            name={cardioLabel(entry)}
            right=""
            sub="Added today"
            progress={names}
            spoken={`${cardioLabel(entry)}, added today, ${names}`}
            hint="Opens its time and numbers."
            onPress={() => open({ cardio: String(index) })}
          />
        );
      })}
      {isToday && !isRunOnlyDay(day) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Puts weights or cardio in today’s workout only. Your plan stays as it is."
          onPress={() => router.push({ pathname: '/add-exercise', params: { day: day.id, today: '1' } })}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
          <Icon name="plus" color={colors.blue} size={20} />
          <Text style={[type.body, { color: colors.blue, fontWeight: '700' }]}>Add exercise</Text>
        </Pressable>
      ) : null}

      {isToday ? (
        <>
          {waiting.length ? (
            <>
              <Text style={type.small}>
                Not saved yet: {waiting.map((w) => `${w.again ? 'a change' : howMuch(w.sets, w.cardio)} for ${w.name}`).join(', ')}.
              </Text>
              <ErrorText>{error}</ErrorText>
              <Button label={waiting.every((w) => w.again) ? 'Save the change' : 'Finish workout'} variant="success" loading={saving} accessibilityHint="Saves it to the history of everyone you logged for." onPress={finish} />
            </>
          ) : null}
          {lifts && !(waiting.length && moves.every((m) => m.done >= m.item.rows.length)) ? (
            <Button
              label={mine?.started && (setsDone(flow) > 0 || !flow.items.some(isAdded)) ? 'Resume, one at a time' : base || doneOn ? 'Do it again' : 'Start workout'}
              icon={<Icon name="play" color={waiting.length || base || doneOn ? colors.blue : '#FFFFFF'} size={18} />}
              variant={waiting.length || base || doneOn ? 'outline' : 'primary'}
              accessibilityHint="Goes through the exercises one at a time, with a rest timer."
              onPress={() => router.push({ pathname: '/workout', params: { day: day.id } })}
            />
          ) : null}
          {!lifts && !hasRun(day) && cardio.length && !some ? <Button label="Log it" onPress={() => open({ cardio: '0' })} /> : null}
          {hasRun(day) ? (
            <Button
              label={runPaused ? 'Resume run' : parts.run ? 'Run it again' : parts.runStatus === 'started' ? 'Have another go' : 'Start run'}
              icon={<Icon name="play" color={lifts ? colors.blue : '#FFFFFF'} size={18} />}
              variant={lifts ? 'outline' : 'primary'}
              onPress={startRun}
            />
          ) : null}
          {waiting.length ? <Button label="Throw these away" variant="ghost" disabled={saving} onPress={discard} style={styles.quiet} /> : null}
          {onRemove && !waiting.length && !base ? <Button label="Take it off today" variant="ghost" onPress={onRemove} style={styles.quiet} /> : null}
        </>
      ) : (
        <>
          {onToday ? <Button label="Do this one today" variant="outline" accessibilityHint="Puts it on today. Your weekly plan stays as it is." onPress={onToday} /> : null}
          {onRemove ? <Button label={page.ahead === 1 ? 'Take it off tomorrow' : 'Take it off this day'} variant="ghost" onPress={onRemove} style={styles.quiet} /> : null}
        </>
      )}
      {saved ? (
        <Text style={[type.body, { color: colors.green, fontWeight: '600' }]} accessibilityLiveRegion="polite">
          {saved}
        </Text>
      ) : null}
      {waiting.length ? null : <ErrorText>{error}</ErrorText>}
    </Card>
  );
}

type RowProps = {
  /** Null on a day that can't be ticked yet. */
  tick: 'all' | 'some' | 'none' | null;
  name: string;
  right: string;
  sub: string;
  progress: string;
  spoken: string;
  hint: string;
  onPress(): void;
};

function Row({ tick, name, right, sub, progress, spoken, hint, onPress }: RowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      {tick ? (
        <View style={[styles.tick, tick === 'all' && styles.tickAll, tick === 'some' && styles.tickSome]}>
          {tick === 'all' ? <Icon name="check" color="#FFFFFF" size={16} /> : null}
        </View>
      ) : null}
      <View style={styles.words}>
        <Text style={[type.body, { fontWeight: '700' }]}>{name}</Text>
        <Text style={type.small}>{sub}</Text>
        {progress ? <Text style={[type.small, { color: colors.green, fontWeight: '700' }]}>{progress}</Text> : null}
      </View>
      {right ? <Text style={[type.small, { fontWeight: '700', color: colors.ink }]}>{right}</Text> : null}
      <Icon name="right" color={colors.placeholder} size={18} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  words: { flex: 1, minWidth: 0, gap: 1 },
  tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.disabled, alignItems: 'center', justifyContent: 'center' },
  tickSome: { borderColor: colors.green, backgroundColor: colors.greenSoft },
  tickAll: { borderColor: colors.green, backgroundColor: colors.green },
  quiet: { minHeight: 44 },
});
