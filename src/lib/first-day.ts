// What a brand-new lifter wants to know before the first workout, and the
// short warm-up line every lifting day gets. Words only, picked by where the
// person trains. Written plainly for someone who has never been in a gym.
import type { Equipment, PlanDay, PlanExercise } from './types';

export type GuideSection = { title: string; points: string[]; steps?: boolean };

/** The same line the how-to guides end with, so "stop" always means the same thing. */
export const STOP_LINE = 'Feeling worked is normal. Sharp pain, dizziness or chest pain means stop.';

function lightSet(first: Pick<PlanExercise, 'name' | 'startWeightLb' | 'timed'>): string {
  if (first.timed) return `one short, easy ${first.name}`;
  return first.startWeightLb === null ? `one slow, easy set of ${first.name}` : `one light set of ${first.name}`;
}

/** "Warm up first: 5 easy minutes..., then one light set of Goblet squat." Null for a day with no lifts. */
export function warmUpLine(day: Pick<PlanDay, 'exercises'>, equipment: Equipment | null | undefined): string | null {
  const first = day.exercises[0];
  if (!first) return null;
  const easy = equipment === 'dumbbells' || equipment === 'bodyweight' ? '5 easy minutes of walking or marching in place' : '5 easy minutes of walking or biking';
  return `Warm up first: ${easy}, then ${lightSet(first)}.`;
}

/** The first-day guide, in reading order. Someone training at home gets nothing about machines or sharing them. */
export function firstDayGuide(equipment: Equipment, firstMove: PlanExercise | null | undefined): GuideSection[] {
  const gym = equipment === 'gym';
  const weights = equipment !== 'bodyweight';
  const out: GuideSection[] = [];

  out.push({
    title: gym ? 'What to bring' : 'What to have ready',
    points: gym
      ? [
          'Water, a small towel, and shoes with a flat, steady sole.',
          'Clothes you can squat and reach in. Nobody is checking what you wear.',
          'Your phone with Valentior on it. It tells you what is next.',
        ]
      : [
          'A clear patch of floor about the size of a bed, and water within reach.',
          weights ? 'Your dumbbells, and a sturdy chair or counter to lean on.' : 'A sturdy chair or counter to lean on, and a towel or mat for the floor.',
          'Bare feet or flat shoes. Socks can slip.',
        ],
  });

  const set = firstMove ? lightSet(firstMove) : 'one light set of your first exercise';
  out.push({
    title: 'Warm up for five minutes',
    points: [
      gym ? 'Walk on a treadmill or ride a bike at an easy pace. You should be able to chat the whole time.' : 'Walk around or march in place at an easy pace. You should be able to chat the whole time.',
      weights && (!firstMove || firstMove.startWeightLb !== null)
        ? `Then do ${set}, with about half the weight Val shows. It is practice, so you don’t need to log it.`
        : `Then do ${set}. It is practice, so you don’t need to log it.`,
    ],
  });

  if (gym) {
    out.push({
      title: 'Set up a machine',
      steps: true,
      points: [
        'Read the picture on the frame. It shows the start, the finish and the muscles it works.',
        'Set the seat so the handles or pads line up with the joint that moves: chest height for a press, knees level with the hinge for legs. A lever or pull pin by the seat moves it.',
        'Pick the weight by sliding the pin all the way into the stack. You lift the plate it is in and every plate above it.',
        'Try two slow reps. If it feels off, stop and move the seat a notch.',
      ],
    });
    out.push({
      title: 'Share the space',
      points: [
        'Someone on the machine you want? Ask “How many sets do you have left?” or “Mind if I work in?” Working in means you take turns while the other person rests.',
        'If someone asks you, “Two more sets” is a perfectly good answer.',
        'Wipe down what you used, and put weights back where they came from.',
        'Staff are happy to show you how a machine works. It’s part of their job.',
      ],
    });
  } else if (weights) {
    out.push({
      title: 'Handle the dumbbells',
      points: [
        'Pick them up with bent knees and a flat back, and put them down the same way.',
        'If yours don’t match the weight Val shows, use the closest one that is lighter.',
      ],
    });
  }

  out.push({
    title: 'What is normal to feel',
    points: [
      'Shaky arms or legs, breathing harder, and feeling a little clumsy. New moves take a few tries.',
      'Mild soreness for a day or two after. It eases as your body gets used to this.',
      'Finishing and thinking you could have done more. That is the plan: Val starts you light.',
    ],
  });
  out.push({ title: 'What means stop', points: [STOP_LINE, 'Stopping early still counts as showing up. Log what you did.'] });
  out.push({
    title: 'Pick something to look forward to',
    points: [`A playlist, a podcast or an audiobook you love. Save it for ${gym ? 'the gym' : 'your workouts'} only, so training is when you find out what happens next.`],
  });
  return out;
}
