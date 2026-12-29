import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { RestBar } from '@/components/rest-bar';
import { Stepper } from '@/components/set-list';
import { Button, Card, Chip, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { type CoachProfile, suggestLoad } from '@/lib/coach';
import { addRest, type Rest, startRest } from '@/lib/rest-timer';
import {
  BAR_LB,
  type Feel,
  FEELS,
  firstSingle,
  firstTry,
  type Gear,
  GEAR,
  gearFor,
  judgeFeel,
  judgeSet,
  judgeSingles,
  LEFT_MOST,
  type Lifting,
  LIFTING,
  liftingFrom,
  MOST_SINGLES,
  movingUp,
  maxWarmUps,
  notch,
  perHand,
  roundDown,
  type Single,
  SINGLE_REST_SEC,
  type Start,
  startFromMax,
  startFromReps,
  startPlan,
  type StartPlan,
  type Tried,
  type Verdict,
} from '@/lib/starting-weight';
import type { PlanExercise, WorkoutSession } from '@/lib/types';

type Props = {
  exercise: PlanExercise;
  /** The sets on the screen. Offered only while one is still to do. */
  rows: { done: boolean }[];
  /** Everything known about how they lift: the first time on an exercise is when it isn't in here. */
  history: WorkoutSession[];
  coach: CoachProfile | null;
  /** First name, when this is for someone else. */
  forName?: string;
  onUse(load: { weightLb: number | null; reps: number }): void;
};

/**
 * "Find your starting weight", on an exercise someone hasn't done before. It
 * opens over the workout, so nothing that was ticked or typed is touched until
 * they choose to use the answer. Not offered for timed holds.
 */
export function StartingWeight(props: Props) {
  const { exercise, rows, history, coach } = props;
  const [open, setOpen] = useState(false);
  // Closing it by accident keeps the place; this goes up when it is started over.
  const [round, setRound] = useState(0);
  const [used, setUsed] = useState(false);
  if (exercise.timed || rows.every((r) => r.done) || suggestLoad(history, exercise.name, exercise, coach).change !== 'start') return null;
  const bodyweight = exercise.startWeightLb === null;
  const title = bodyweight ? 'Find how many reps to start with' : `Find ${props.forName ? `${props.forName}’s` : 'your'} starting weight`;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint="A few questions and a light set or two."
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.offer, used && styles.offerUsed, pressed && { opacity: 0.6 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {used ? (
            <Text style={type.small}>{bodyweight ? 'These reps are' : 'This weight is'} from {props.forName ? `${props.forName}’s` : 'your'} try-out set.</Text>
          ) : (
            <>
              <Text style={styles.offerTitle}>{title}</Text>
              <Text style={type.small}>First time on this? Try a light set and Val works it out.</Text>
            </>
          )}
        </View>
        <Text style={styles.offerGo}>{used ? 'Again' : 'Start'}</Text>
      </Pressable>
      <Guide
        key={round}
        {...props}
        open={open}
        title={title}
        onClose={() => setOpen(false)}
        onUsed={() => {
          setUsed(true);
          setOpen(false);
          setRound((n) => n + 1);
        }}
      />
    </>
  );
}

const restNow = (seconds: number) => startRest(Date.now(), seconds);

type Step = 'about' | 'try' | 'max' | 'answer';

function Guide({ exercise, history, coach, forName, onUse, open, title, onClose, onUsed }: Props & { open: boolean; title: string; onClose(): void; onUsed(): void }) {
  const [known] = useState(() => ({ lifting: liftingFrom(coach, history), gear: gearFor(exercise) }));
  const [lifting, setLifting] = useState<Lifting | null>(known.lifting);
  const [gear, setGear] = useState<Gear | null>(known.gear);
  const [otherGear, setOtherGear] = useState(false);
  const [step, setStep] = useState<Step>('about');
  const [rest, setRest] = useState<Rest | null>(null);
  const [answer, setAnswer] = useState<Start | null>(null);
  const [weight, setWeight] = useState(0);
  const [reps, setReps] = useState(8);
  const [tries, setTries] = useState<Tried[]>([]);
  const [feels, setFeels] = useState<{ weightLb: number | null; feel: Feel }[]>([]);
  /** What the last try said to do next. */
  const [advice, setAdvice] = useState<string | null>(null);

  const plan = lifting && gear ? startPlan(exercise, coach, lifting, gear) : null;
  const opening = plan ? firstTry(plan, exercise, suggestLoad([], exercise.name, exercise, coach).weightLb, history) : null;
  const your = forName ? `${forName}’s` : 'your';
  const each = gear && perHand(exercise.name, gear) ? ', each hand' : '';

  function begin(to: 'try' | 'max') {
    setTries([]);
    setFeels([]);
    setAdvice(null);
    if (opening && plan) {
      setWeight(opening.weightLb);
      setReps(plan.path === 'reps' ? plan.reps : 8);
    }
    setStep(to);
  }

  function finish(start: Start) {
    setRest(null);
    setAnswer(start);
    setStep('answer');
  }

  function hear(verdict: Verdict) {
    if ('start' in verdict) return finish(verdict.start);
    setAdvice(verdict.again.why);
    setWeight(verdict.again.weightLb);
    setRest(restNow(120));
  }

  let body: ReactNode = null;
  let footer: ReactNode = null;

  if (step === 'about') {
    body = (
      <>
        {coach?.birthYear ? null : (
          <Card>
            <Text style={type.heading}>{forName ? `${forName}’s age isn’t in Valentior` : 'Your age isn’t in Valentior yet'}</Text>
            <Text style={type.body}>So this keeps to a light start that suits anyone. With an age, it can work out more.</Text>
            {forName ? null : (
              <Button
                label="Add your age"
                variant="outline"
                onPress={() => {
                  onClose();
                  router.push('/about-you');
                }}
                style={{ minHeight: 48 }}
              />
            )}
          </Card>
        )}
        {known.gear === null || otherGear ? (
          <Choice<Gear> title="What will you use?" options={GEAR} value={gear} onPick={setGear} />
        ) : known.gear === 'body' ? null : (
          <View style={styles.with}>
            <Text style={[type.body, { flexShrink: 1 }]}>
              With: <Text style={{ fontWeight: '700' }}>{GEAR.find((g) => g.id === known.gear)?.label}</Text>
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Use something else" onPress={() => setOtherGear(true)} hitSlop={8} style={styles.change}>
              <Text style={styles.changeText}>Change</Text>
            </Pressable>
          </View>
        )}
        <Choice<Lifting> title={`How long ${forName ? `has ${forName}` : 'have you'} been lifting weights regularly?`} options={LIFTING} value={lifting} onPick={setLifting} />
        {plan ? (
          <Card>
            <Text style={type.heading}>{plan.path === 'reps' ? 'One easy set' : plan.path === 'form' ? 'A light set, then small steps' : 'The lighter way'}</Text>
            <Text style={type.body}>{HOW[plan.path]}</Text>
            {plan.minor ? <Text style={[type.body, { fontWeight: '700' }]}>Have an adult who knows this lift with you the whole time.</Text> : null}
            {plan.max ? null : plan.noMax ? <Text style={type.small}>{plan.noMax}</Text> : null}
          </Card>
        ) : null}
        <Safety />
      </>
    );
    footer = (
      <>
        <Button
          label={!plan ? 'Pick an answer first' : plan.path === 'estimate' ? 'Use a lighter set' : 'Let’s go'}
          disabled={!plan}
          accessibilityHint={plan?.max ? 'The safer way, and the one to use without a spotter.' : undefined}
          onPress={() => begin('try')}
        />
        {plan?.max ? <Button label="Test my one-rep max" variant="outline" onPress={() => begin('max')} /> : null}
      </>
    );
  } else if (step === 'max' && plan && opening) {
    return (
      <Frame open={open} title={title} onClose={onClose} onBack={() => setStep('about')} rest={rest} onRest={setRest}>
        <MaxTest plan={plan} each={each} first={opening.from ? roundDown(opening.weightLb / 0.6, plan.gear) : null} onRest={(sec) => setRest(restNow(sec))} onDone={(max) => finish(startFromMax(plan, max, true))} onLighter={() => begin('try')} />
      </Frame>
    );
  } else if (step === 'try' && plan) {
    const count = Math.max(tries.length, feels.length) + 1;
    const change = (w: number) => setWeight(w);
    const weightBox = (
      <Stepper
        title={`Weight (lb${each})`}
        label={`weight in pounds${each}`}
        kind="weight"
        value={weight}
        onChange={change}
        onMinus={() => change(notch(weight, plan.gear, -1))}
        onPlus={() => change(notch(weight, plan.gear, 1))}
      />
    );
    const intro = advice ? (
      <View accessibilityLiveRegion="polite">
        <Tip>{advice}</Tip>
      </View>
    ) : null;

    if (plan.path === 'reps') {
      body = (
        <>
          <Card>
            <Text style={type.heading}>Do one easy set</Text>
            <Text style={type.body}>Slow, clean reps. Stop while you still have 2 or 3 left, or when your form slips.</Text>
            <Stepper title="Reps you did" label="reps you did" kind="count" value={reps} onChange={setReps} onMinus={() => setReps(Math.max(0, reps - 1))} onPlus={() => setReps(reps + 1)} />
          </Card>
          <Left onPick={(left) => finish(startFromReps(plan, exercise.name, reps, left))} />
        </>
      );
    } else if (plan.path === 'form') {
      const band = plan.gear === 'band';
      body = (
        <>
          <Text style={type.label}>TRY {count}</Text>
          {intro}
          <Card>
            <Text style={type.heading}>
              Do {plan.reps} slow, clean reps{band ? ' with a light band' : ''}
            </Text>
            {band ? null : weightBox}
            {band ? null : <Text style={type.small}>{tryHint(plan, opening?.from ?? null, count)}</Text>}
          </Card>
          <Text style={type.heading}>How was that?</Text>
          {FEELS.map((f) => (
            <Chip
              key={f.id}
              label={f.label}
              description={f.desc}
              selected={false}
              onPress={() => {
                const next = [...feels, { weightLb: band ? null : weight, feel: f.id }];
                setFeels(next);
                hear(judgeFeel(plan, next));
              }}
            />
          ))}
        </>
      );
    } else {
      body = (
        <>
          <Text style={type.label}>TRY {count}</Text>
          {intro}
          <Card>
            <Text style={type.heading}>{count === 1 ? 'Pick a weight you could lift about 10 times' : 'Same again with this weight'}</Text>
            <Text style={type.body}>
              {count === 1 ? 'Warm up with 5 to 10 easy reps at about half of it. Then do 6 to 8 clean reps' : 'Do 6 to 8 clean reps'} and stop with 2 or 3 left. Don’t go until you can’t.
            </Text>
            {weightBox}
            <Stepper title="Reps you did" label="reps you did" kind="count" value={reps} onChange={setReps} onMinus={() => setReps(Math.max(0, reps - 1))} onPlus={() => setReps(reps + 1)} />
            <Text style={type.small}>{tryHint(plan, opening?.from ?? null, count)}</Text>
          </Card>
          <Left
            onPick={(left) => {
              const next = [...tries, { weightLb: weight, reps, left }];
              setTries(next);
              hear(judgeSet(plan, next));
            }}
          />
        </>
      );
    }
  } else if (step === 'answer' && answer && plan) {
    const w = answer.weightLb;
    body = (
      <>
        <View style={styles.answer} accessible accessibilityLiveRegion="polite" accessibilityLabel={`Start with ${w === null ? '' : `${w} pounds${each}, `}${answer.reps} reps`}>
          <Text style={styles.answerLabel}>START WITH</Text>
          <Text style={styles.answerBig} adjustsFontSizeToFit numberOfLines={1}>
            {w === null ? `${answer.reps} reps` : `${w} lb × ${answer.reps}`}
          </Text>
          {each ? <Text style={styles.answerEach}>in each hand</Text> : null}
        </View>
        <Text style={type.body}>{answer.reason}</Text>
        {answer.note ? <Tip>{answer.note}</Tip> : null}
        <Card>
          <Text style={type.heading}>Change it if you like</Text>
          {w === null ? null : (
            <Stepper
              title={`Weight (lb${each})`}
              label={`starting weight in pounds${each}`}
              kind="weight"
              value={w}
              onChange={(n) => setAnswer({ ...answer, weightLb: n })}
              onMinus={() => setAnswer({ ...answer, weightLb: notch(w, plan.gear, -1) })}
              onPlus={() => setAnswer({ ...answer, weightLb: notch(w, plan.gear, 1) })}
            />
          )}
          <Stepper
            title="Reps"
            label="starting reps"
            kind="count"
            value={answer.reps}
            onChange={(n) => setAnswer({ ...answer, reps: Math.max(1, n) })}
            onMinus={() => setAnswer({ ...answer, reps: Math.max(1, answer.reps - 1) })}
            onPlus={() => setAnswer({ ...answer, reps: answer.reps + 1 })}
          />
        </Card>
        <Card>
          <Text style={type.heading}>Going up from here</Text>
          <Text style={type.body}>{movingUp(plan, coach, exercise.name, answer)}</Text>
        </Card>
        <Text style={type.small}>The sets you just tried aren’t added to {your} workout.</Text>
      </>
    );
    footer = (
      <>
        <Button
          label={w === null ? `Use ${answer.reps} ${answer.reps === 1 ? 'rep' : 'reps'}` : `Use ${w} lb`}
          variant="success"
          accessibilityHint="Puts it on the sets that aren’t ticked yet."
          onPress={() => {
            onUse({ weightLb: w, reps: answer.reps });
            onUsed();
          }}
        />
        <Button label="Start over" variant="ghost" onPress={() => { setRest(null); setAnswer(null); setStep('about'); }} style={{ minHeight: 44 }} />
      </>
    );
  }

  return (
    <Frame open={open} title={title} onClose={onClose} onBack={step === 'try' ? () => setStep('about') : undefined} rest={rest} onRest={setRest} footer={footer}>
      {body}
    </Frame>
  );
}

const HOW: Record<StartPlan['path'], string> = {
  estimate: 'Do one set you can finish with 2 or 3 reps left. Valentior works out your one-rep max from it, then takes off a share for how long you’ve been lifting and your age.',
  form: 'Do a set with a weight that feels light. If your form stays clean and it’s easy, go up one small step. Stop when the last reps take some work.',
  reps: 'Do one set and stop while you still have a few left. That says how many to do in each set.',
};

function tryHint(plan: StartPlan, from: string | null, count: number): string {
  if (count > 1) return 'Use the closest weight there is.';
  const light = from ? `Going by your ${from}, this is a light one to begin with.` : 'Not sure? This is a light one to begin with.';
  return plan.gear === 'barbell' ? `${light} Count the bar: an empty one is usually 45 lb.` : light;
}

/** When to ask a doctor. Said to everyone, and nothing is asked or kept. */
function Safety() {
  return (
    <View style={styles.safety}>
      <Text style={type.heading}>Ask a doctor first if</Text>
      <Text style={type.body}>you have heart trouble, high blood pressure, diabetes or kidney disease, you’re pregnant or had a baby or surgery lately, or this move hurts.</Text>
      <Text style={type.body}>Stop if you get chest pain, feel dizzy or faint, or feel sharp pain.</Text>
      <Text style={type.small}>This is general guidance, not medical advice.</Text>
    </View>
  );
}

function Choice<T extends string>({ title, options, value, onPick }: { title: string; options: { id: T; label: string }[]; value: T | null; onPick(id: T): void }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text style={type.heading}>{title}</Text>
      <View style={styles.wrap}>
        {options.map((o) => (
          <Chip key={o.id} label={o.label} selected={value === o.id} onPress={() => onPick(o.id)} />
        ))}
      </View>
    </View>
  );
}

function Left({ onPick }: { onPick(left: number): void }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text style={type.heading}>How many more clean reps could you have done?</Text>
      <View style={styles.wrap}>
        {Array.from({ length: LEFT_MOST + 1 }, (_, n) => (
          <Chip
            key={n}
            label={n === 0 ? 'None' : n === LEFT_MOST ? `${n}+` : String(n)}
            accessibilityLabel={n === 0 ? 'None left' : n === LEFT_MOST ? `${n} or more left` : `${n} left`}
            selected={false}
            onPress={() => onPick(n)}
            style={styles.left}
          />
        ))}
      </View>
    </View>
  );
}

/** A real one-rep max: three warm-ups, then single lifts with a long rest between them. */
function MaxTest({ plan, each, first, onRest, onDone, onLighter }: { plan: StartPlan; each: string; /** A guess from a similar lift. */ first: number | null; onRest(sec: number): void; onDone(maxLb: number): void; onLighter(): void }) {
  const [guess, setGuess] = useState(first ?? 0);
  const [safe, setSafe] = useState(false);
  /** Warm-ups done. Null before it has begun. */
  const [warm, setWarm] = useState<number | null>(null);
  const [singles, setSingles] = useState<Single[]>([]);
  const [weight, setWeight] = useState(0);
  const [none, setNone] = useState(false);

  const box = (title: string, value: number, set: (n: number) => void) => (
    <Stepper title={title} label={`${title.toLowerCase()} in pounds`} kind="weight" value={value} display={value > 0 ? undefined : 'Type it'} onChange={set} onMinus={() => set(value > 0 ? notch(value, plan.gear, -1) : 0)} onPlus={() => set(value > 0 ? notch(value, plan.gear, 1) : plan.gear === 'barbell' ? BAR_LB : 50)} />
  );

  if (none) {
    return (
      <>
        <Tip>None of those went up, so there’s no max to go by today. That happens. A lighter set will still find your starting weight.</Tip>
        <Button label="Use a lighter set" onPress={onLighter} />
      </>
    );
  }

  if (warm === null) {
    return (
      <>
        <Card>
          <Text style={type.heading}>What do you think you can lift once?</Text>
          {box(`Weight (lb${each})`, guess, setGuess)}
          <Text style={type.small}>{first ? 'A guess from a similar lift you do. Change it to what fits.' : 'Go by what you’ve lifted before.'} No idea? Use a lighter set instead.</Text>
        </Card>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: safe }} onPress={() => setSafe(!safe)} style={[styles.agree, safe && styles.agreeOn]}>
          <View style={[styles.tick, safe && styles.tickOn]}>{safe ? <Icon name="check" color="#FFFFFF" size={18} /> : null}</View>
          <Text style={[type.body, { flex: 1 }]}>
            {plan.gear === 'barbell' ? 'Someone is spotting me, or the safety bars are set.' : 'I know how to set this machine and let go of it safely.'} I’ve done this move before with good form.
          </Text>
        </Pressable>
        <Button
          label="Start the warm-up"
          disabled={!safe || !(guess > 0)}
          onPress={() => {
            setWarm(0);
            setWeight(firstSingle(plan, guess));
          }}
        />
        <Button label="I lifted that lately, use it" variant="ghost" accessibilityHint="Skips the test and works from this max." disabled={!(guess > 0)} onPress={() => onDone(guess)} />
        <Button label="Use a lighter set instead" variant="ghost" onPress={onLighter} />
      </>
    );
  }

  const steps = maxWarmUps(plan, guess);
  if (warm < steps.length) {
    const s = steps[warm];
    return (
      <>
        <Text style={type.label}>
          WARM-UP {warm + 1} OF {steps.length}
        </Text>
        <Card>
          <Text style={type.display}>
            {s.weightLb} lb{each}
          </Text>
          <Text style={type.body}>{s.reps} smooth reps, then rest {s.restSec / 60} {s.restSec === 60 ? 'minute' : 'minutes'}.</Text>
        </Card>
        <Button
          label="Done"
          onPress={() => {
            setWarm(warm + 1);
            onRest(s.restSec);
          }}
        />
        <Button label="That was already heavy" variant="ghost" accessibilityHint="Stops the test and uses a lighter set." onPress={onLighter} />
      </>
    );
  }

  const best = Math.max(0, ...singles.filter((s) => s.made).map((s) => s.weightLb));
  const did = (made: boolean) => {
    const next = [...singles, { weightLb: weight, made }];
    setSingles(next);
    const verdict = judgeSingles(plan, next);
    if ('nextLb' in verdict) {
      setWeight(verdict.nextLb);
      onRest(SINGLE_REST_SEC);
    } else if (verdict.maxLb) onDone(verdict.maxLb);
    else setNone(true);
  };
  return (
    <>
      <Text style={type.label}>
        SINGLE LIFT {singles.length + 1}, {MOST_SINGLES} AT MOST
      </Text>
      <Card>
        <Text style={type.heading}>Lift it once, with good form</Text>
        {box(`Weight (lb${each})`, weight, setWeight)}
        <Text style={type.small}>{best ? `Best so far: ${best} lb.` : 'A lift only counts if your form held.'} Rest about 3 minutes between lifts.</Text>
      </Card>
      <Button label="I got it" variant="success" onPress={() => did(true)} />
      <Button label="Missed it" variant="outline" onPress={() => did(false)} />
      {best ? <Button label={`Stop here, ${best} lb is my max`} variant="ghost" onPress={() => onDone(best)} /> : null}
    </>
  );
}

function Frame({ open, title, onClose, onBack, rest, onRest, footer, children }: { open: boolean; title: string; onClose(): void; onBack?: () => void; rest: Rest | null; onRest(rest: Rest | null): void; footer?: ReactNode; children: ReactNode }) {
  return (
    <Modal visible={open} animationType="slide" onRequestClose={onBack ?? onClose} statusBarTranslucent>
      <SafeAreaView edges={['top', 'bottom']} style={styles.screen} accessibilityViewIsModal>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
          <View style={styles.head}>
            <Text style={[type.title, { flex: 1 }]} accessibilityRole="header">
              {title}
            </Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close and go back to the workout" hitSlop={8} style={styles.close}>
              <Icon name="close" color={colors.ink} size={20} />
            </Pressable>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {rest || footer || onBack ? (
            <View style={styles.footer}>
              {rest ? <RestBar key={rest.startedAt} rest={rest} onMore={() => onRest(addRest(rest, Date.now(), 30))} onDone={() => onRest(null)} /> : null}
              {footer}
              {onBack && !footer ? <Button label="Back" variant="ghost" onPress={onBack} style={{ minHeight: 44 }} /> : null}
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  offer: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 2, borderColor: colors.blue, backgroundColor: colors.blueSoft },
  offerUsed: { minHeight: 44, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  offerTitle: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: colors.ink },
  offerGo: { flexShrink: 0, fontSize: 14, fontWeight: '700', color: colors.blue },
  screen: { flex: 1, backgroundColor: colors.bg },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.sm },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  content: { gap: space.lg, paddingHorizontal: space.xl, paddingTop: space.sm, paddingBottom: space.xl },
  footer: { gap: space.sm, paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.lg },
  with: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  change: { minHeight: 44, justifyContent: 'center' },
  changeText: { fontSize: 14, fontWeight: '700', color: colors.blue },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  left: { minWidth: 48, alignItems: 'center' },
  safety: { gap: 6, padding: space.md, borderRadius: radius.md, backgroundColor: '#FFF1E8' },
  answer: { gap: 2, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.ink },
  answerLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.4, color: colors.blueOnDark },
  answerBig: { fontSize: 40, lineHeight: 48, fontWeight: '700', color: '#FFFFFF' },
  answerEach: { fontSize: 14, color: '#E8ECF5' },
  agree: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card },
  agreeOn: { borderColor: colors.blue },
  tick: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.blue, borderColor: colors.blue },
});
