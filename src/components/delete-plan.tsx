import { type PlanChoice, PlanQuestion } from '@/components/plan-question';
import { useStore } from '@/lib/auth';
import { deletePlan, deleteWorkout, unfinishedLine } from '@/lib/delete-plan';
import { hasWorkouts, listDayNames, workoutsOf } from '@/lib/keep-plan';
import { DAY_NAMES } from '@/lib/plan';
import { type SavedPlan, savedPlansFor } from '@/lib/saved-plans';
import type { OnboardingAnswers, PlanDay, WeeklyPlan, WorkoutSession } from '@/lib/types';

const HISTORY = 'Workouts you’ve done stay in your history and on Progress.';

type Props = {
  plan: WeeklyPlan;
  answers: OnboardingAnswers | null;
  sessions: WorkoutSession[];
  /** Something was deleted. `said` is what to tell them. */
  onDone(said: string): Promise<void>;
  onClose(): void;
};

/** What was ticked and not finished is said before anything goes. */
function firstSaved(days: PlanDay[], me: string, sessions: WorkoutSession[]): string[] {
  const waiting = unfinishedLine(days, me, sessions, new Date());
  return waiting ? [`What was ticked and not finished (${waiting}) is saved to the history first.`] : [];
}

/** Asks before one workout comes out of the plan. The only workout there is takes the plan with it. */
export function DeleteWorkout({ day, ...props }: Props & { day: PlanDay }) {
  const store = useStore();
  const { plan, answers, sessions, onDone, onClose } = props;
  const others = workoutsOf(plan).filter((d) => d.id !== day.id);
  if (!others.length) return <DeletePlan {...props} only={day} />;
  const left = listDayNames(others.map((d) => d.dayOfWeek));
  const name = `${DAY_NAMES[day.dayOfWeek]}’s ${day.title}`;
  return (
    <PlanQuestion
      title="Delete this workout?"
      intro={`${name} comes off your plan, every week.`}
      current={plan}
      limitations={answers?.limitations}
      choices={[
        {
          label: `Delete ${name}`,
          lines: [
            `You keep ${others.length} ${others.length === 1 ? 'workout' : 'workouts'}, on ${left}. Your workout days follow.`,
            ...(answers?.runner ? ['Your runs stay, and are placed around what’s left.'] : []),
            HISTORY,
            ...firstSaved([day], store.userId, sessions),
          ],
          working: 'Taking it off your week.',
          danger: true,
          run: async () => {
            await deleteWorkout(store, plan, day.id, new Date());
            await onDone(`Deleted ${name}. You work out on ${left}.`);
          },
        },
      ]}
      cancel="Keep it"
      noCopy="Without a copy, this workout can’t be brought back."
      onClose={onClose}
    />
  );
}

/**
 * Asks before the plan in use goes. `only` when it was asked for by deleting
 * the last workout, `saved` when it was asked for on its saved copy.
 */
export function DeletePlan({ plan, answers, sessions, onDone, onClose, only, saved }: Props & { only?: PlanDay; saved?: SavedPlan }) {
  const store = useStore();
  const plans = savedPlansFor(store);
  const workouts = workoutsOf(plan);
  const n = workouts.length;
  const runner = !!answers?.runner;
  const them = n === 1 ? 'Your workout comes' : `Your ${n} workouts come`;
  const first = firstSaved(plan.days, store.userId, sessions);
  const too = saved ? ' The saved copy goes too.' : '';

  const remove = async (keepRuns: boolean) => {
    await deletePlan(store, plan, keepRuns, new Date());
    // They asked for all of it to go, so it isn't offered back under the plans they had before.
    if (saved) {
      await plans.remove(saved.id);
      await plans.forget(saved.plan).catch(() => undefined);
    }
  };
  const choices: PlanChoice[] = [
    ...(runner && n
      ? [
          {
            label: 'Delete my workouts, keep my runs',
            lines: [`${them} off Plans and Today.${too} Your running plan carries on where it is.`, HISTORY, ...first],
            working: 'Taking your workouts off your week.',
            danger: true,
            run: async () => {
              await remove(true);
              await onDone('Deleted your workouts. Your runs are still on.');
            },
          },
        ]
      : []),
    {
      label: runner ? 'Delete it all, and stop my running plan' : 'Delete my plan',
      lines: [
        `${n ? `${them} off Plans and Today.${too}` : 'Your runs come off Plans and Today.'}${runner ? ' Your running plan stops, and would start again from the beginning.' : ''}`,
        runner ? 'Workouts and runs you’ve done stay in your history and on Progress.' : HISTORY,
        ...first,
      ],
      working: 'Deleting your plan.',
      danger: true,
      run: async () => {
        await remove(false);
        await onDone('Your plan is deleted.');
      },
    },
    ...(saved
      ? [
          {
            label: 'Delete only the saved copy',
            lines: ['You keep using the plan. It just isn’t saved any more.'],
            working: 'Deleting the saved copy.',
            run: async () => {
              await plans.remove(saved.id);
              await onDone(`Deleted the saved copy of “${saved.name}”. You’re still using the plan.`);
            },
          },
        ]
      : []),
  ];
  return (
    <PlanQuestion
      title={saved ? `Delete “${saved.name}”?` : 'Delete your plan?'}
      intro={
        saved
          ? 'This is the plan you’re using now.'
          : only
            ? `${only.title} is the only workout in your plan, so deleting it deletes the plan.`
            : 'You can get a new plan any time.'
      }
      // Nothing to copy when it is only runs, or when the copy is what is being deleted.
      current={saved || !hasWorkouts(plan) ? null : plan}
      limitations={answers?.limitations}
      choices={choices}
      cancel="Keep my plan"
      noCopy={store.social ? 'Without a copy, look under “Plans you had before” in Saved plans to get it back.' : 'Without a copy, this plan can’t be brought back.'}
      onClose={onClose}
    />
  );
}
