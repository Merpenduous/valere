// Which part of the body an exercise is mainly for, worked out from its name,
// so Progress can show where the sets went. One part each: a bench press is
// "chest" although shoulders and arms help. Pure, so it can be tested.
import { exerciseKey } from './exercise-progress';
import { slotOf } from './plan';
import type { MovementSlot, ScannedEquipment } from './types';

export type Muscle = 'legs' | 'glutes' | 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'other';

export const MUSCLE_NAMES: Record<Muscle, string> = {
  legs: 'Legs',
  glutes: 'Glutes and hamstrings',
  chest: 'Chest',
  back: 'Back',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core',
  other: 'Something else',
};

/** The ones worth showing with nothing in them. */
export const MAIN_MUSCLES: Muscle[] = ['legs', 'glutes', 'chest', 'back', 'shoulders', 'arms', 'core'];

/**
 * Tried in order against the folded name ("lat pulldown", "rdl"), so the more
 * telling words come first: a "leg curl" is hamstrings before "curl" makes it
 * arms, and a "calf press" is legs before "press" makes it anything.
 */
const WORDS: [RegExp, Muscle][] = [
  // Whole-body moves that no one part owns.
  [/\b(burpee|jumping jack|thruster|clean|snatch|turkish|battle rope|sled|bear crawl)\b/, 'other'],
  [/\b(leg curl|hamstring|nordic|deadlift|rdl|glute|hip thrust|bridge|good morning|swing|pull through|back extension|hyperextension|kickback leg|donkey|clamshell|hip abduction|abductor|side lying leg raise|lateral band walk|hinge)\b/, 'glutes'],
  [/\b(calf|squat|lunge|leg press|leg extension|step up|stepup|wall sit|hip adduction|adductor|pistol|quad)\b/, 'legs'],
  [/\b(plank|dead bug|deadbug|bird dog|crunch|situp|hollow|pallof|woodchop|wood chop|russian twist|knee raise|leg raise|mountain climber|carry|superman|ab wheel|rollout|toe touch|core|oblique|v up|flutter)\b/, 'core'],
  // Before "press", "row" and "pulldown", which these names can hold too.
  [/\b(tricep|bicep|pushdown|skull ?crusher|close grip|preacher|kickback)\b/, 'arms'],
  [/\b(face pull|rear delt|reverse fly|lateral raise|side raise|front raise|upright row|shoulder|overhead press|military|arnold|landmine press|pike|wall slide|pull apart|push press|delt)\b/, 'shoulders'],
  [/\b(row|pulldown|pullup|chinup|chin up|lat|shrug|y raise|pullover|back)\b/, 'back'],
  [/\b(bench|pushup|chest|floor press|fly|crossover|pec|dip|incline.* press|decline.* press|press)\b/, 'chest'],
  [/\b(curl|arm|wrist|forearm)\b/, 'arms'],
];

const SLOTS: Record<Exclude<MovementSlot, 'other'>, Muscle> = { squat: 'legs', single_leg: 'legs', hinge: 'glutes', push: 'chest', pull: 'back', press: 'shoulders', core: 'core' };

/** The part an exercise is mainly for. A machine Val scanned says so itself; otherwise the name does. */
export function muscleOf(name: string, scanned?: ScannedEquipment[]): Muscle {
  const key = exerciseKey(name);
  const hit = WORDS.find(([re]) => re.test(key));
  if (hit) return hit[1];
  const slot = slotOf(name, scanned);
  return slot ? SLOTS[slot] : 'other';
}
