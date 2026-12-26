// Step-by-step how-to guides for every exercise and cardio machine in Valere.
//
// Plans can name moves the app has never seen (Val writes some plans, and gym
// scans add machine moves), so guides are found by matching words in the name,
// not only by exact name. Anything still unmatched gets plain general steps for
// its kind of equipment, plus Val's own cue for that move.

import type { ImageSource } from 'expo-image';

import type { CardioMachine, Equipment, WeeklyPlan } from './types';

/**
 * A picture bundled with the app: `require('../../assets/guides/goblet-squat.png')`.
 * See docs/exercise-images.md for the format every guide picture follows.
 */
export type GuideImage = number | ImageSource;

export type ExerciseGuide = {
  /** Heading for the guide, e.g. "Goblet squat". */
  title: string;
  /** What you need, e.g. "One dumbbell or kettlebell". */
  gear: string;
  /** Numbered steps, in order. Short and plain. */
  steps: string[];
  /** Form cues to keep in mind while you move. */
  tips: string[];
  /** When to stop or what to avoid. */
  safety: string[];
  /** True when no guide matched the name and these are general steps for its equipment. */
  general?: boolean;
  /** A start-and-finish picture of the move, when one ships with the app and shows exactly the move that was asked for. */
  image?: GuideImage;
  /** What the picture shows, for screen readers. Used only with `image`. */
  imageAlt?: string;
};

type Entry = Omit<ExerciseGuide, 'general'> & {
  /**
   * Word groups that identify the move. A name matches a group when it has
   * every word in it; the group with the most words wins, so "leg curl" beats
   * "curl". A word written "!word" rules the group out when the name has it:
   * "ohp !dumbbell" matches "OHP" but not "Dumbbell OHP".
   */
  match: string[];
  /** Names that match only when they are the whole name, e.g. "bicycle": "Bicycles" but not "Stationary bicycle". */
  only?: string[];
  /** Words that rule this guide out whichever group matched, e.g. "cable" for a floor move. */
  not?: string[];
  /**
   * The least equipment the move needs, on the same scale as the onboarding
   * answer: nothing, home dumbbells, or a gym. Val is only offered the titles
   * the person's equipment covers (see `guideTitlesFor`).
   */
  needs: Equipment;
  /**
   * Other names for exactly the move drawn in `image`. Many names share a
   * guide's steps without being the same move ("Barbell hip thrust",
   * "Dumbbell reverse lunge"), so the picture shows only for the guide's own
   * title and these names, compared whole.
   */
  imageAlsoFor?: string[];
  /** Pictures for versions of the move that look different, e.g. the same squat holding a dumbbell. */
  versions?: { names: string[]; image: GuideImage; imageAlt: string }[];
};

// ---------- Strength library ----------

const LIBRARY: Entry[] = [
  // Squats
  {
    title: 'Goblet squat',
    image: require('../../assets/guides/goblet-squat.png'),
    imageAlt:
      'Start: standing tall, holding one dumbbell upright against the chest with both hands. Finish: hips sat down until the thighs are about level, chest up, heels flat, dumbbell still at the chest.',
    imageAlsoFor: ['dumbbell goblet squat'],
    needs: 'dumbbells',
    gear: 'One dumbbell or kettlebell',
    match: ['goblet squat', 'goblet', 'dumbbell squat', 'kettlebell squat'],
    steps: [
      'Hold one dumbbell upright against your chest, both hands cupping the top end.',
      'Stand with feet a little wider than your hips, toes turned out slightly.',
      'Take a breath and brace your stomach.',
      'Sit your hips down between your heels, keeping your chest up.',
      'Go as low as you can while your heels stay flat.',
      'Push the floor away to stand tall, and breathe out at the top.',
    ],
    tips: ['Knees follow the line of your toes.', 'Keep the weight close to your chest the whole time.', 'Elbows point down, not out.'],
    safety: ['Only go as deep as feels comfortable on your knees and hips.', 'Stop if you feel sharp pain.'],
  },
  {
    title: 'Box or chair squat',
    image: require('../../assets/guides/box-or-chair-squat.png'),
    imageAlt:
      'Start: standing just in front of a chair, arms reaching forward. Finish: hips back and down, lightly touching the seat, chest leaning forward a little, feet flat.',
    imageAlsoFor: ['chair squat', 'bodyweight chair squat', 'sit to stand'],
    versions: [
      {
        names: ['box goblet squat', 'dumbbell box squat'],
        image: require('../../assets/guides/box-goblet-squat.png'),
        imageAlt:
          'Start: standing just in front of a box, holding one dumbbell upright against the chest. Finish: hips back and down, lightly touching the box, chest leaning forward a little, feet flat.',
      },
      {
        names: ['chair goblet squat'],
        image: require('../../assets/guides/chair-goblet-squat.png'),
        imageAlt:
          'Start: standing just in front of a chair, holding one dumbbell upright against the chest. Finish: hips back and down, lightly touching the seat, chest leaning forward a little, feet flat.',
      },
    ],
    needs: 'bodyweight',
    gear: 'A sturdy box, bench or chair (a dumbbell if your plan lists a weight)',
    match: ['box squat', 'chair squat', 'box goblet squat', 'chair goblet squat', 'bench squat', 'sit to stand', 'dumbbell box squat'],
    steps: [
      'Stand in front of the box or chair, feet hip width apart, a step away from it.',
      'If your plan lists a weight, hold a dumbbell against your chest.',
      'Brace your stomach and push your hips back.',
      'Bend your knees and sit down slowly until you lightly touch the seat.',
      'Without flopping down, press through your whole foot and stand up tall.',
    ],
    tips: ['Touch the seat, don’t rest on it.', 'Lean your chest forward a little as you sit back.', 'Squeeze your glutes at the top.'],
    safety: ['Make sure the chair can’t slide, for example against a wall.', 'Use a higher seat if your knees complain.'],
  },
  {
    title: 'Bodyweight squat',
    image: require('../../assets/guides/bodyweight-squat.png'),
    imageAlt:
      'Start: standing tall, feet shoulder width apart, arms reaching forward. Finish: hips back and down until the thighs are about level with the floor, heels flat, arms still forward.',
    imageAlsoFor: ['air squat'],
    needs: 'bodyweight',
    gear: 'Nothing',
    match: ['squat', 'bodyweight squat', 'air squat'],
    steps: [
      'Stand with feet shoulder width apart, toes turned out slightly.',
      'Reach your arms forward for balance.',
      'Push your hips back and bend your knees as if sitting in a chair.',
      'Lower until your thighs are about level with the floor, or as low as is comfortable.',
      'Press through your heels to stand up tall.',
    ],
    tips: ['Chest stays up and proud.', 'Heels stay on the floor.', 'Knees follow your toes.'],
    safety: ['Use a chair behind you to tap if balance is shaky.', 'Stop if your knees hurt, not just feel worked.'],
  },
  {
    title: 'Barbell back squat',
    needs: 'gym',
    gear: 'Barbell and squat rack',
    match: ['back squat', 'barbell squat'],
    steps: [
      'Set the bar in the rack at about armpit height, and the safety arms just below your lowest squat.',
      'Step under the bar and rest it across your upper back, not your neck.',
      'Grip the bar just outside your shoulders, stand up to lift it, and take two small steps back.',
      'Feet shoulder width apart. Breathe in and brace your stomach.',
      'Sit your hips back and down, knees following your toes, until your thighs are about level.',
      'Drive up through your whole foot, breathe out at the top, and rack the bar when done.',
    ],
    tips: ['Squeeze the bar to keep your upper back tight.', 'Eyes forward, chest up.', 'Keep the bar over the middle of your foot.'],
    safety: ['Always set the safety arms.', 'Start with the empty bar until the movement feels smooth.'],
  },
  {
    title: 'Front squat',
    needs: 'gym',
    gear: 'Barbell and squat rack',
    match: ['front squat', 'barbell front squat'],
    steps: [
      'Set the bar in the rack at shoulder height, with safety arms set.',
      'Step in so the bar rests on the front of your shoulders, close to your throat.',
      'Hold it with fingertips under the bar, or cross your arms over it, elbows high.',
      'Step back, feet shoulder width apart, and brace.',
      'Squat straight down, keeping your elbows up and chest tall.',
      'Stand back up and rack the bar when done.',
    ],
    tips: ['Elbows high keeps the bar from rolling forward.', 'Stay upright, like your back is against a wall.'],
    safety: ['If the bar starts to slip forward, let it drop onto the safety arms.', 'Start light; wrist stretch helps.'],
  },
  {
    title: 'Leg press',
    needs: 'gym',
    gear: 'Leg press machine',
    match: ['leg press', 'single leg press'],
    steps: [
      'Sit with your back and head flat against the pad.',
      'Place feet hip width apart in the middle of the platform.',
      'Press the platform up a little and release the safety handles.',
      'Bend your knees slowly toward your chest until they reach about a right angle.',
      'Push through your whole foot to straighten your legs, stopping just short of locking your knees.',
      'Re-engage the safety handles before you get off.',
    ],
    tips: ['Knees track over your toes, not inward.', 'Keep your lower back pressed into the seat.', 'Lower slowly, push up smoothly.'],
    safety: ['Never lock your knees straight at the top.', 'If your lower back lifts off the pad, don’t go as deep.'],
  },
  {
    title: 'Hack squat',
    needs: 'gym',
    gear: 'Hack squat machine',
    match: ['hack squat'],
    steps: [
      'Stand on the platform with your back and shoulders against the pads.',
      'Feet hip width apart, a little forward on the platform.',
      'Release the safety handles.',
      'Bend your knees and lower slowly until your thighs are about level.',
      'Push through your whole foot to stand back up.',
      'Lock the safety handles when finished.',
    ],
    tips: ['Back stays flat on the pad.', 'Knees follow your toes.'],
    safety: ['Start with the sled empty or very light.', 'Don’t lock your knees at the top.'],
  },
  {
    title: 'Smith machine squat',
    needs: 'gym',
    gear: 'Smith machine',
    match: ['smith squat', 'smith machine squat'],
    steps: [
      'Set the bar at shoulder height and the stoppers just below your lowest squat.',
      'Step under so the bar rests on your upper back.',
      'Place your feet slightly in front of the bar, shoulder width apart.',
      'Twist the bar to unhook it, and brace your stomach.',
      'Squat down until your thighs are about level, then stand back up.',
      'Twist the bar back onto the hooks when done.',
    ],
    tips: ['Feet a little forward lets you sit back.', 'Keep your chest up.'],
    safety: ['Always set the stoppers.', 'Know how to rehook the bar before you start.'],
  },
  {
    title: 'Wall sit',
    needs: 'bodyweight',
    gear: 'A wall',
    match: ['wall sit', 'wall squat'],
    steps: [
      'Stand with your back flat against a wall.',
      'Walk your feet out about two feet in front of you.',
      'Slide down until your knees are bent, as close to a right angle as is comfortable.',
      'Keep your back on the wall and hold for the time in your plan.',
      'Slide back up the wall to finish.',
    ],
    tips: ['Knees stay over your ankles, not past your toes.', 'Breathe steadily the whole time.'],
    safety: ['Stay higher on the wall if your knees ache.'],
  },

  // Hinges and glutes
  {
    title: 'Romanian deadlift',
    image: require('../../assets/guides/romanian-deadlift.png'),
    imageAlt:
      'Start: standing tall with two dumbbells in front of the thighs. Finish: hips pushed back, back flat and leaning forward, knees slightly bent, dumbbells just below the knees and close to the legs.',
    imageAlsoFor: ['dumbbell romanian deadlift', 'rdl', 'dumbbell rdl'],
    needs: 'dumbbells',
    gear: 'Dumbbells or a barbell',
    match: ['romanian deadlift', 'romanian', 'rdl', 'stiff leg deadlift', 'stiff legged deadlift', 'straight leg deadlift'],
    steps: [
      'Stand tall holding the weights in front of your thighs, feet hip width apart.',
      'Unlock your knees with a slight bend, and keep them there.',
      'Push your hips straight back, letting the weights slide down the front of your legs.',
      'Keep your back flat and lower until you feel a stretch in the backs of your legs.',
      'Squeeze your glutes and drive your hips forward to stand tall.',
    ],
    tips: ['Think “close the car door with your hips.”', 'Weights stay close to your legs.', 'Neck in line with your back; look at the floor ahead.'],
    safety: ['Stop lowering when your back starts to round.', 'Skip it or go very light if your lower back hurts.'],
  },
  {
    title: 'Deadlift',
    needs: 'gym',
    gear: 'Barbell (or dumbbells)',
    match: ['deadlift', 'conventional deadlift', 'barbell deadlift'],
    steps: [
      'Stand with your feet hip width apart, the bar over the middle of your feet.',
      'Push your hips back and grab the bar just outside your legs.',
      'Shins touch the bar, back flat, chest up. Take a big breath and brace.',
      'Push the floor away with your legs, keeping the bar close as it rises.',
      'Stand tall with hips forward and shoulders back.',
      'Lower the bar by pushing your hips back first, then bending your knees.',
    ],
    tips: ['Squeeze your armpits to keep the bar close.', 'Hips and shoulders rise together.'],
    safety: ['Never round your lower back to reach the bar.', 'Start light; form first, weight later.'],
  },
  {
    title: 'Trap bar deadlift',
    needs: 'gym',
    gear: 'Trap (hex) bar',
    match: ['trap bar', 'hex bar'],
    steps: [
      'Step inside the bar, feet hip width apart, centered.',
      'Push your hips back, bend your knees, and grab the handles.',
      'Back flat, chest up. Breathe in and brace.',
      'Stand up by pushing the floor away.',
      'Finish tall, then lower by sitting your hips back and down.',
    ],
    tips: ['Arms hang straight like ropes.', 'Look slightly ahead, not up.'],
    safety: ['Keep your back flat from start to finish.'],
  },
  {
    title: 'Glute bridge',
    image: require('../../assets/guides/glute-bridge.png'),
    imageAlt:
      'Start: lying on the back, knees bent, feet flat, arms by the sides. Finish: hips lifted so the body is straight from knees to shoulders.',
    imageAlsoFor: ['hip bridge', 'bodyweight glute bridge'],
    needs: 'bodyweight',
    gear: 'Nothing (a mat helps)',
    match: ['glute bridge', 'bridge', 'hip bridge'],
    steps: [
      'Lie on your back with knees bent, feet flat and hip width apart.',
      'Rest your arms by your sides, palms down.',
      'Tighten your stomach so your ribs stay down.',
      'Push through your heels and lift your hips until your body is straight from knees to shoulders.',
      'Squeeze your glutes for a second at the top.',
      'Lower slowly back to the floor.',
    ],
    tips: ['Push through your heels, not your toes.', 'Don’t arch your lower back at the top.'],
    safety: ['If your hamstrings cramp, bring your feet a little closer to you.'],
  },
  {
    title: 'Single-leg glute bridge',
    image: require('../../assets/guides/single-leg-glute-bridge.png'),
    imageAlt:
      'Start: lying on the back with one foot flat on the floor and the other leg held up straight. Finish: hips lifted until the body and the raised leg make one straight line.',
    imageAlsoFor: ['single leg bridge', 'one leg glute bridge', 'one leg bridge'],
    needs: 'bodyweight',
    gear: 'Nothing (a mat helps)',
    match: ['single leg glute bridge', 'single leg bridge', 'one leg bridge', 'one leg glute bridge'],
    steps: [
      'Lie on your back with knees bent and feet flat.',
      'Lift one foot and straighten that leg, or hug that knee to your chest.',
      'Press through the heel on the floor and lift your hips.',
      'Keep your hips level, then squeeze at the top.',
      'Lower slowly. Do all reps, then switch legs.',
    ],
    tips: ['Imagine a glass of water on your belly; don’t tip it.', 'Ribs stay down.'],
    safety: ['Go back to two legs if your back or hamstring cramps.'],
  },
  {
    title: 'Hip thrust',
    image: require('../../assets/guides/hip-thrust.png'),
    imageAlt:
      'Start: sitting on the floor with the upper back against a bench, knees bent, a dumbbell across the hips. Finish: hips lifted so the body is flat from knees to shoulders, shins straight up and down, chin tucked.',
    imageAlsoFor: ['dumbbell hip thrust'],
    needs: 'gym',
    gear: 'A bench (and a barbell or dumbbell if your plan lists a weight)',
    match: ['hip thrust', 'barbell hip thrust'],
    steps: [
      'Sit on the floor with your upper back against the edge of a bench.',
      'If using weight, rest it across your hips (a pad makes it comfortable).',
      'Bend your knees with feet flat, about hip width apart.',
      'Tuck your chin and push through your heels to lift your hips.',
      'Stop when your body is flat from knees to shoulders and squeeze your glutes.',
      'Lower your hips slowly toward the floor.',
    ],
    tips: ['Shins are straight up and down at the top.', 'Keep your chin tucked and eyes forward.'],
    safety: ['Don’t over-arch your back at the top.', 'Use a pad under a barbell.'],
  },
  {
    title: 'Kettlebell swing',
    needs: 'gym',
    gear: 'One kettlebell',
    match: ['swing', 'kettlebell swing'],
    steps: [
      'Stand with feet a little wider than hips, the kettlebell a foot in front of you.',
      'Hinge at your hips, grab the handle with both hands, and tilt it toward you.',
      'Hike it back between your legs like a football snap.',
      'Snap your hips forward to swing it up to chest height. Your arms just guide it.',
      'Let it fall back between your legs, hinging your hips to meet it, and repeat.',
    ],
    tips: ['It’s a hip snap, not a squat or an arm lift.', 'Squeeze your glutes hard at the top.'],
    safety: ['Keep your back flat.', 'Clear space around you before you start.'],
  },
  {
    title: 'Back extension',
    needs: 'gym',
    gear: 'Back extension (45 degree) bench',
    match: ['back extension', 'hyperextension', '45 degree', 'roman chair'],
    steps: [
      'Set the pad so it sits just below your hip bones.',
      'Hook your heels under the foot pads.',
      'Cross your arms over your chest.',
      'Bend at your hips and lower your upper body slowly.',
      'Squeeze your glutes to lift back up until your body is in a straight line.',
    ],
    tips: ['Move at the hips, not by bending your back.', 'Stop at straight; don’t lean back past it.'],
    safety: ['Go slowly; skip it if it pinches your lower back.'],
  },
  {
    title: 'Leg curl',
    needs: 'gym',
    gear: 'Leg curl machine',
    match: ['leg curl', 'hamstring curl', 'lying leg curl', 'seated leg curl'],
    steps: [
      'Adjust the machine so your knees line up with its pivot point.',
      'Set the ankle pad just above your heels.',
      'Hold the handles and keep your hips pressed down into the pad.',
      'Curl your heels toward your glutes.',
      'Pause, then lower slowly back to the start.',
    ],
    tips: ['Lower slower than you lift.', 'Keep your hips still.'],
    safety: ['Start light; hamstrings cramp easily at first.'],
  },
  {
    title: 'Cable pull-through',
    needs: 'gym',
    gear: 'Cable machine with a rope',
    match: ['pull through', 'cable pull through'],
    steps: [
      'Set the pulley at the bottom and attach a rope.',
      'Face away from the machine, holding the rope between your legs.',
      'Walk forward a couple of steps; feet a little wider than hips.',
      'Push your hips back, letting the rope pull your hands through your legs.',
      'Squeeze your glutes and drive your hips forward to stand tall.',
    ],
    tips: ['Arms just hold the rope; your hips do the work.', 'Flat back throughout.'],
    safety: ['Stand far enough out that the weight never touches down mid-set.'],
  },

  // Single leg
  {
    title: 'Step-up',
    image: require('../../assets/guides/step-up.png'),
    imageAlt:
      'Start: one whole foot on a box and the other on the floor, a dumbbell in each hand at the sides. Finish: standing tall on the box with both feet.',
    imageAlsoFor: ['dumbbell stepup', 'box stepup', 'dumbbell box stepup'],
    needs: 'bodyweight',
    gear: 'A sturdy box, bench or step (dumbbells optional)',
    match: ['stepup', 'box stepup', 'dumbbell stepup'],
    steps: [
      'Stand facing the box. If using weight, hold dumbbells at your sides.',
      'Place one whole foot flat on the box.',
      'Lean slightly forward and push through that heel to stand up on the box.',
      'Bring your other foot up to meet it, standing tall.',
      'Step back down with the same foot you brought up last, slowly.',
      'Do all reps on one leg, then switch.',
    ],
    tips: ['Let the top leg do the work; don’t push off the back foot.', 'Knee follows your toes.'],
    safety: ['Use a lower step if your knee aches.', 'Make sure the box can’t tip or slide.'],
  },
  {
    title: 'Split squat',
    image: require('../../assets/guides/split-squat.png'),
    imageAlt:
      'Start: a long stance with one foot forward and the back heel lifted, hands on hips. Finish: the back knee straight down, just above the floor, chest tall and front shin upright.',
    imageAlsoFor: ['bodyweight split squat'],
    needs: 'bodyweight',
    gear: 'Nothing (dumbbells optional)',
    match: ['split squat', 'static lunge', 'dumbbell split squat'],
    steps: [
      'Take a long step forward with one foot, back heel lifted.',
      'Keep your feet hip width apart, like standing on train tracks.',
      'Lower your back knee straight down toward the floor.',
      'Stop just before it touches; front shin stays fairly upright.',
      'Push through your front foot to rise. Do all reps, then switch legs.',
    ],
    tips: ['Move straight down and up, like an elevator.', 'Chest tall, hips square.'],
    safety: ['Hold a wall or chair for balance.', 'Put a pad under your back knee if it bumps the floor.'],
  },
  {
    title: 'Bulgarian split squat',
    needs: 'bodyweight',
    gear: 'A bench (dumbbells optional)',
    match: ['bulgarian', 'rear foot elevated', 'rear foot elevated split squat', 'dumbbell bulgarian split squat'],
    steps: [
      'Stand about two feet in front of a bench, facing away.',
      'Rest the top of one foot on the bench behind you.',
      'Lower your back knee toward the floor, keeping your front heel down.',
      'Go as low as is comfortable, then push through your front foot to rise.',
      'Do all reps, then switch legs.',
    ],
    tips: ['Lean your chest forward a little.', 'Front knee follows your toes.'],
    safety: ['Start with bodyweight; balance comes first.'],
  },
  {
    title: 'Reverse lunge',
    image: require('../../assets/guides/reverse-lunge.png'),
    imageAlt:
      'Start: standing tall with feet together under the hips, hands on hips. Finish: one foot stepped back, both knees bent, the back knee just above the floor and the front knee over the ankle.',
    imageAlsoFor: ['bodyweight reverse lunge'],
    needs: 'bodyweight',
    gear: 'Nothing (dumbbells optional)',
    match: ['reverse lunge', 'lunge', 'back lunge'],
    steps: [
      'Stand tall with feet hip width apart.',
      'Take a big step backward with one foot, landing on the ball of the foot.',
      'Lower your back knee toward the floor until both knees are bent.',
      'Front knee stays over your ankle.',
      'Push through your front heel to step back to standing.',
      'Switch legs, or do all reps on one side first.',
    ],
    tips: ['Step back softly, as if the floor is fragile.', 'Keep your chest up.'],
    safety: ['Hold a wall for balance at first.', 'Take shorter steps if your knee is sore.'],
  },
  {
    title: 'Walking lunge',
    needs: 'bodyweight',
    gear: 'Open floor space (dumbbells optional)',
    match: ['walking lunge', 'forward lunge'],
    steps: [
      'Stand tall with feet together.',
      'Step forward with one leg and lower until both knees are bent.',
      'Front knee stays over your ankle; back knee hovers above the floor.',
      'Push through the front foot and bring the back foot forward to stand.',
      'Step out with the other leg and keep going.',
    ],
    tips: ['Take a long enough step that your front shin stays fairly upright.', 'Keep your torso tall.'],
    safety: ['Clear the path ahead of you.'],
  },
  {
    title: 'Leg extension',
    needs: 'gym',
    gear: 'Leg extension machine',
    match: ['leg extension', 'quad extension'],
    steps: [
      'Adjust the seat so your knees line up with the machine’s pivot.',
      'Set the ankle pad just above your feet, on your shins.',
      'Hold the handles and sit tall.',
      'Straighten your legs to lift the pad.',
      'Pause at the top, then lower slowly.',
    ],
    tips: ['Lower slower than you lift.', 'Keep your hips on the seat.'],
    safety: ['Use light weight; skip it if it hurts your kneecaps.'],
  },
  {
    title: 'Hip abduction',
    needs: 'gym',
    gear: 'Hip abduction machine (or a band)',
    match: ['abduction', 'abductor', 'hip abduction'],
    steps: [
      'Sit in the machine with the pads on the outside of your knees.',
      'Sit tall and hold the handles.',
      'Push your knees outward against the pads.',
      'Pause when they’re as wide as is comfortable.',
      'Bring them back together slowly.',
    ],
    tips: ['Move smoothly; don’t bounce.', 'Back stays against the seat.'],
    safety: ['Stay in a comfortable range at first.'],
  },
  {
    title: 'Hip adduction',
    needs: 'gym',
    gear: 'Hip adduction machine',
    match: ['adduction', 'adductor', 'hip adduction', 'inner thigh'],
    steps: [
      'Set the pads to a comfortable starting width before sitting.',
      'Sit with the pads on the inside of your knees.',
      'Squeeze your knees together.',
      'Pause, then let them open slowly.',
    ],
    tips: ['Control the way back out.', 'Sit tall.'],
    safety: ['Start with a narrow width; don’t force a big stretch.'],
  },
  {
    title: 'Calf raise',
    needs: 'bodyweight',
    gear: 'A step or a calf raise machine (dumbbells optional)',
    match: ['calf', 'calve', 'calf raise', 'standing calf raise', 'seated calf raise'],
    steps: [
      'Stand with the balls of your feet on a step, heels hanging off.',
      'Hold a rail or wall for balance.',
      'Lower your heels slowly below the step.',
      'Push up onto your toes as high as you can.',
      'Pause at the top, then lower slowly.',
    ],
    tips: ['Full range: all the way down, all the way up.', 'Keep your knees straight but not locked.'],
    safety: ['Do them on flat floor if the step feels unsteady.'],
  },

  // Push (chest and arms)
  {
    title: 'Dumbbell bench press',
    image: require('../../assets/guides/dumbbell-bench-press.png'),
    imageAlt:
      'Start: lying on a flat bench, feet on the floor, a dumbbell beside each side of the chest, forearms straight up. Finish: both dumbbells pressed straight up over the chest.',
    imageAlsoFor: ['flat dumbbell bench press'],
    needs: 'gym',
    gear: 'Two dumbbells and a flat bench',
    match: ['dumbbell bench press', 'dumbbell bench', 'dumbbell chest press', 'dumbbell press flat'],
    steps: [
      'Sit on the end of the bench with the dumbbells on your thighs.',
      'Lie back, bringing the dumbbells to your chest as you go.',
      'Plant your feet, and pinch your shoulder blades together.',
      'Press the dumbbells straight up over your chest.',
      'Lower slowly until they’re beside your chest, elbows at about 45 degrees.',
      'Press back up. To finish, bring them to your chest and sit up.',
    ],
    tips: ['Elbows angle down toward your hips, not straight out.', 'Feet stay flat and still.'],
    safety: ['Don’t drop dumbbells to the sides; lower them to your chest first.', 'Go lighter if your shoulder pinches.'],
  },
  {
    title: 'Barbell bench press',
    needs: 'gym',
    gear: 'Barbell, bench and rack',
    match: ['bench press', 'barbell bench press', 'barbell bench'],
    steps: [
      'Lie on the bench with your eyes under the bar.',
      'Grip the bar a little wider than your shoulders. Plant your feet.',
      'Pinch your shoulder blades together and lift the bar off the rack.',
      'Lower it slowly to the middle of your chest.',
      'Press it back up over your shoulders.',
      'Return it to the rack when done.',
    ],
    tips: ['Elbows angle toward your hips.', 'Bar moves in a slight arc back over your shoulders.'],
    safety: ['Use a spotter or safety arms for anything heavy.', 'Never put a thumbless grip on the bar.'],
  },
  {
    title: 'Incline dumbbell press',
    needs: 'gym',
    gear: 'Two dumbbells and an adjustable bench',
    match: ['incline press', 'incline bench', 'incline dumbbell press', 'incline bench press', 'incline dumbbell bench press'],
    steps: [
      'Set the bench back to a low incline, about 30 degrees.',
      'Sit with dumbbells on your thighs and lie back, bringing them to your shoulders.',
      'Press the dumbbells up over your upper chest.',
      'Lower slowly to the sides of your chest.',
      'Press back up.',
    ],
    tips: ['Shoulder blades pinched back.', 'Elbows at about 45 degrees.'],
    safety: ['A steeper bench works the shoulders more; keep it low if they’re sore.'],
  },
  {
    title: 'Floor press',
    image: require('../../assets/guides/floor-press.png'),
    imageAlt:
      'Start: lying on the floor with knees bent, upper arms resting on the floor, a dumbbell in each hand above the elbow. Finish: both dumbbells pressed straight up over the chest.',
    imageAlsoFor: ['dumbbell floor press'],
    needs: 'dumbbells',
    gear: 'Two dumbbells',
    match: ['floor press', 'dumbbell floor press'],
    steps: [
      'Sit on the floor with dumbbells next to your hips, knees bent.',
      'Lie back with a dumbbell in each hand at your chest.',
      'Press both straight up over your chest.',
      'Lower until your upper arms rest on the floor; pause there.',
      'Press back up.',
    ],
    tips: ['Elbows at about 45 degrees from your body.', 'Let your arms settle on the floor, don’t bounce.'],
    safety: ['Roll to your side to set the dumbbells down safely.'],
  },
  {
    title: 'Push-up',
    needs: 'bodyweight',
    gear: 'Nothing',
    match: ['pushup', 'push up', 'pressup !leg'],
    steps: [
      'Start on hands and toes, hands a little wider than your shoulders.',
      'Make a straight line from head to heels; squeeze your glutes.',
      'Bend your elbows to lower your chest toward the floor.',
      'Stop just above the floor, elbows at about 45 degrees.',
      'Push the floor away to straighten your arms.',
    ],
    tips: ['Body moves as one plank.', 'Look at the floor just ahead of your hands.'],
    safety: ['Use the incline or knee version if your hips sag.'],
  },
  {
    title: 'Incline push-up',
    image: require('../../assets/guides/incline-push-up.png'),
    imageAlt:
      'Start: hands on the edge of a bench, arms straight, body in one straight line from head to heels. Finish: elbows bent and chest lowered to the edge of the bench, body still straight.',
    imageAlsoFor: ['bench pushup'],
    needs: 'bodyweight',
    gear: 'A bench, counter or wall',
    match: ['incline pushup', 'wall pushup', 'bench pushup', 'counter pushup', 'hand elevated pushup'],
    steps: [
      'Place your hands on the edge of a bench or counter, a little wider than your shoulders.',
      'Walk your feet back until your body is a straight line.',
      'Bend your elbows to lower your chest to the edge.',
      'Push away to straighten your arms.',
    ],
    tips: ['The higher the surface, the easier it is.', 'Squeeze your glutes to stay straight.'],
    safety: ['Make sure the surface won’t slide or tip.'],
  },
  {
    title: 'Knee push-up',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['knee pushup', 'kneeling pushup'],
    steps: [
      'Start on your hands and knees, hands a little wider than shoulders.',
      'Walk your hands forward so your body is straight from knees to head.',
      'Lower your chest toward the floor.',
      'Push back up.',
    ],
    tips: ['Hips stay in line, not sticking up.', 'Elbows at about 45 degrees.'],
    safety: ['Pad your knees with a mat or towel.'],
  },
  {
    title: 'Machine chest press',
    needs: 'gym',
    gear: 'Chest press machine',
    match: ['chest press', 'machine chest press', 'seated chest press'],
    steps: [
      'Set the seat so the handles line up with the middle of your chest.',
      'Sit tall with your back against the pad, feet flat.',
      'Grip the handles and press them forward until your arms are straight.',
      'Bring them back slowly until you feel a light stretch in your chest.',
    ],
    tips: ['Shoulders stay down and back.', 'Don’t lock your elbows hard.'],
    safety: ['Don’t let the weight stack slam between reps.'],
  },
  {
    title: 'Chest fly',
    needs: 'gym',
    gear: 'Pec deck machine or dumbbells',
    match: ['fly', 'flye', 'pec deck', 'chest fly', 'pec fly'],
    steps: [
      'On a machine, set the seat so the handles are at chest height. With dumbbells, lie on a bench with them over your chest.',
      'Keep a soft bend in your elbows.',
      'Open your arms wide in an arc until you feel a stretch across your chest.',
      'Squeeze your chest to bring your hands back together.',
    ],
    tips: ['Think “hug a big tree.”', 'Elbow bend stays the same the whole time.'],
    safety: ['Don’t stretch further than is comfortable for your shoulders.'],
  },
  {
    title: 'Cable crossover',
    needs: 'gym',
    gear: 'Cable machine with two handles',
    match: ['cable fly', 'crossover', 'cable crossover', 'cable chest fly'],
    steps: [
      'Set both pulleys above shoulder height and grab a handle in each hand.',
      'Step forward into a split stance, arms out wide.',
      'With a soft bend in your elbows, bring your hands down and together in front of your hips.',
      'Squeeze, then let your arms open slowly.',
    ],
    tips: ['Lean forward slightly.', 'Keep the elbow bend fixed.'],
    safety: ['Use light weight so the cables don’t pull your shoulders back.'],
  },
  {
    title: 'Dip',
    needs: 'gym',
    gear: 'Dip bars or an assisted dip machine',
    match: ['dip', 'assisted dip', 'bench dip', 'tricep dip'],
    steps: [
      'Grip the bars and lift yourself up with straight arms (on the assisted machine, kneel on the pad).',
      'Lean forward slightly and bend your elbows to lower your body.',
      'Stop when your upper arms are about level with the floor.',
      'Press back up to straight arms.',
    ],
    tips: ['Shoulders stay down, away from your ears.', 'Elbows point back, not out.'],
    safety: ['Don’t go so deep that your shoulders hurt.', 'Use more assistance rather than cutting depth too short.'],
  },
  {
    title: 'Triceps pushdown',
    needs: 'gym',
    gear: 'Cable machine with a rope or bar',
    match: ['pushdown', 'tricep', 'triceps', 'tricep pushdown', 'triceps pushdown'],
    steps: [
      'Set the pulley high and grab the rope or bar.',
      'Stand tall, elbows tucked against your sides.',
      'Push down until your arms are straight.',
      'Pause, then let your hands rise slowly to about chest height.',
    ],
    tips: ['Only your forearms move; elbows stay pinned.', 'Don’t lean over the weight.'],
    safety: ['Stop if your elbows ache.'],
  },
  {
    title: 'Overhead triceps extension',
    needs: 'dumbbells',
    gear: 'One dumbbell or a cable',
    match: ['overhead extension', 'triceps extension', 'tricep extension', 'overhead triceps extension', 'skull crusher'],
    steps: [
      'Hold one dumbbell with both hands over your head, arms straight.',
      'Keep your elbows pointing forward, close to your head.',
      'Bend your elbows to lower the weight behind your head.',
      'Straighten your arms to lift it back up.',
    ],
    tips: ['Upper arms stay still.', 'Ribs down; don’t arch your back.'],
    safety: ['Start light; go seated if standing feels wobbly.'],
  },

  // Pull (back and arms)
  {
    title: 'Seated cable row',
    image: require('../../assets/guides/seated-cable-row.png'),
    imageAlt:
      'Start: sitting tall with knees slightly bent and feet on the platform, arms straight, holding the cable handle. Finish: the handle pulled to the stomach, elbows back, back still tall.',
    imageAlsoFor: ['cable row', 'cable seated row'],
    needs: 'gym',
    gear: 'Cable row machine',
    match: ['seated row', 'cable row', 'seated cable row', 'low row'],
    steps: [
      'Sit on the bench with feet on the platform and knees slightly bent.',
      'Grab the handle, sit tall, arms straight in front of you.',
      'Pull the handle to your stomach, driving your elbows back.',
      'Squeeze your shoulder blades together for a second.',
      'Let your arms straighten slowly, keeping your back tall.',
    ],
    tips: ['Chest up; don’t rock back and forth.', 'Lead with your elbows, not your hands.'],
    safety: ['Keep your back straight; don’t round forward to reach.'],
  },
  {
    title: 'Lat pulldown',
    image: require('../../assets/guides/lat-pulldown.png'),
    imageAlt:
      'Start: sitting with thighs under the pad, arms reaching up to a wide bar. Finish: the bar pulled down to the upper chest, elbows down by the ribs.',
    imageAlsoFor: ['cable lat pulldown'],
    needs: 'gym',
    gear: 'Lat pulldown machine',
    match: ['pulldown', 'lat pulldown', 'lat', 'pull down'],
    steps: [
      'Set the knee pad so your thighs are snug under it.',
      'Grab the bar a little wider than your shoulders and sit down.',
      'Lean back slightly and lift your chest.',
      'Pull the bar down to your upper chest, elbows driving toward your ribs.',
      'Let the bar rise slowly until your arms are straight.',
    ],
    tips: ['Shoulders down, away from your ears.', 'Don’t swing your body to move the weight.'],
    safety: ['Never pull the bar behind your neck.'],
  },
  {
    title: 'One-arm dumbbell row',
    image: require('../../assets/guides/one-arm-dumbbell-row.png'),
    imageAlt:
      'Start: one hand and the same knee on a bench, back flat, the other arm hanging straight with a dumbbell. Finish: the dumbbell pulled up toward the hip, elbow close to the side, back still flat.',
    imageAlsoFor: ['single arm dumbbell row'],
    needs: 'dumbbells',
    gear: 'One dumbbell and a bench or chair',
    match: ['one arm row', 'single arm row', 'dumbbell row', 'one arm dumbbell row', 'single arm dumbbell row'],
    steps: [
      'Put one hand and the same knee on a bench (or one hand on a chair seat).',
      'Hold the dumbbell in the other hand, arm hanging straight.',
      'Keep your back flat, like a tabletop.',
      'Pull the dumbbell toward your hip, elbow close to your side.',
      'Lower it slowly. Do all reps, then switch sides.',
    ],
    tips: ['Pull to your hip, not your chest.', 'Don’t twist your body to lift it.'],
    safety: ['Keep your back flat and neck relaxed.'],
  },
  {
    title: 'Bent-over row',
    needs: 'dumbbells',
    gear: 'Barbell or two dumbbells',
    match: ['bent over row', 'barbell row', 'bentover row'],
    steps: [
      'Hold the weight in front of your thighs, feet hip width apart.',
      'Bend your knees slightly and hinge forward until your chest is angled toward the floor.',
      'Let your arms hang straight down.',
      'Pull the weight toward your lower ribs.',
      'Lower it slowly with control.',
    ],
    tips: ['Back stays flat the whole time.', 'Squeeze your shoulder blades at the top.'],
    safety: ['Skip it or use the chest-supported version if your lower back is sore.'],
  },
  {
    title: 'Machine row',
    needs: 'gym',
    gear: 'Row machine with a chest pad, or a T-bar',
    match: ['chest supported row', 'machine row', 'tbar row', 't bar row', 'tbar', 'seated machine row'],
    steps: [
      'Set the seat so the handles are at chest height with your chest on the pad.',
      'Grab the handles, arms straight.',
      'Pull your elbows back, squeezing your shoulder blades.',
      'Return slowly until your arms are straight.',
    ],
    tips: ['Chest stays on the pad.', 'Lead with your elbows.'],
    safety: ['Don’t let the weight yank your arms forward.'],
  },
  {
    title: 'Inverted row',
    needs: 'gym',
    gear: 'A low bar, rings or suspension straps',
    match: ['inverted row', 'australian row', 'ring row', 'trx row', 'suspension row'],
    steps: [
      'Set a bar about waist height (a Smith machine bar works).',
      'Lie under it and grab it with hands shoulder width apart.',
      'Straighten your body from heels to head, heels on the floor.',
      'Pull your chest up to the bar.',
      'Lower slowly until your arms are straight.',
    ],
    tips: ['Squeeze your glutes to keep your hips up.', 'The more upright you stand, the easier it is.'],
    safety: ['Make sure the bar is locked in place.'],
  },
  {
    title: 'Towel row',
    image: require('../../assets/guides/towel-row.png'),
    imageAlt:
      'Start: leaning back with a straight body and straight arms, holding a towel looped around a post, feet near its base. Finish: chest pulled in toward the hands, elbows back, body still straight.',
    needs: 'bodyweight',
    gear: 'A towel and a sturdy post or closed door',
    match: ['towel row', 'door row', 'doorway row'],
    steps: [
      'Loop a towel around a sturdy post or the handles of a closed door.',
      'Hold one end in each hand and step close, feet near the base.',
      'Lean back until your arms are straight and your body is straight.',
      'Pull your chest toward your hands, elbows back.',
      'Lower back slowly.',
    ],
    tips: ['Walk your feet closer to make it harder.', 'Squeeze your shoulder blades.'],
    safety: ['Test the post or door first; it must not move or open toward you.'],
  },
  {
    title: 'Pull-up',
    needs: 'gym',
    gear: 'A pull-up bar',
    match: ['pullup', 'chinup', 'pull up', 'chin up'],
    steps: [
      'Grab the bar a little wider than your shoulders and hang with straight arms.',
      'Pull your shoulders down away from your ears.',
      'Pull your chest up toward the bar until your chin clears it.',
      'Lower slowly to straight arms.',
    ],
    tips: ['Don’t kick or swing.', 'Think about driving your elbows to your back pockets.'],
    safety: ['Use the assisted version or a band until you can do a few with good form.'],
  },
  {
    title: 'Assisted pull-up',
    needs: 'gym',
    gear: 'Assisted pull-up machine or a band',
    match: ['assisted pullup', 'assisted chinup', 'band pullup', 'assisted pull up'],
    steps: [
      'Set the weight: on this machine, more weight means more help.',
      'Kneel or stand on the platform and grab the handles above.',
      'Pull your chest up toward the handles until your chin passes them.',
      'Lower slowly until your arms are straight.',
    ],
    tips: ['Shoulders down before you pull.', 'Use less help over time.'],
    safety: ['Step off carefully; the platform can spring up.'],
  },
  {
    title: 'Band row',
    needs: 'gym',
    gear: 'A resistance band',
    match: ['band row', 'resistance band row', 'seated band row'],
    steps: [
      'Anchor the band at chest height, or loop it around your feet while sitting.',
      'Hold an end in each hand, arms straight.',
      'Pull your hands toward your ribs, elbows back.',
      'Squeeze your shoulder blades, then return slowly.',
    ],
    tips: ['Step further away for more tension.', 'Sit or stand tall.'],
    safety: ['Check the band for nicks before using it.'],
  },
  {
    title: 'Prone Y raise',
    image: require('../../assets/guides/prone-y-raise.png'),
    imageAlt:
      'Seen from above. Start: lying face down with the forehead on a towel, arms stretched overhead in a Y, thumbs up. Finish: both arms lifted a little off the floor, the rest of the body still.',
    needs: 'bodyweight',
    gear: 'A mat (very light dumbbells optional)',
    match: ['y raise', 'prone y', 'prone y raise', 'prone'],
    steps: [
      'Lie face down with your arms stretched overhead in a Y shape, thumbs up.',
      'Rest your forehead on a towel.',
      'Squeeze your shoulder blades and lift both arms off the floor.',
      'Hold for a second, then lower slowly.',
    ],
    tips: ['Small lift; don’t arch your lower back.', 'Keep your neck long.'],
    safety: ['Stop if your shoulders pinch.'],
  },
  {
    title: 'Face pull',
    image: require('../../assets/guides/face-pull.png'),
    imageAlt:
      'Start: standing with arms straight out in front, holding a rope on a cable at head height. Finish: the rope pulled to the forehead and split apart, hands beside the ears, elbows high and wide.',
    imageAlsoFor: ['cable face pull', 'cable rope face pull', 'rope face pull'],
    needs: 'gym',
    gear: 'Cable machine with a rope (or a band)',
    match: ['face pull', 'cable face pull'],
    steps: [
      'Set the pulley at about head height and attach a rope.',
      'Grab both ends with thumbs pointing back toward you.',
      'Step back so your arms are straight.',
      'Pull the rope toward your forehead, splitting the ends apart.',
      'Finish with hands beside your ears and elbows high, then return slowly.',
    ],
    tips: ['Elbows stay high, level with your shoulders.', 'Squeeze your upper back.'],
    safety: ['Use light weight; this is about control.'],
  },
  {
    title: 'Reverse fly',
    needs: 'dumbbells',
    gear: 'Light dumbbells or a reverse fly machine',
    match: ['reverse fly', 'rear delt', 'rear delt fly', 'reverse pec deck'],
    steps: [
      'Hinge forward with a flat back, or sit facing the machine pad.',
      'Hold the weights with a soft bend in your elbows.',
      'Raise your arms out to the sides until level with your shoulders.',
      'Squeeze your shoulder blades, then lower slowly.',
    ],
    tips: ['Lead with your elbows.', 'Neck relaxed.'],
    safety: ['Go light; small muscles.'],
  },
  {
    title: 'Biceps curl',
    needs: 'dumbbells',
    gear: 'Dumbbells, a barbell or a cable',
    match: ['curl', 'bicep curl', 'biceps curl', 'dumbbell curl', 'barbell curl', 'cable curl'],
    steps: [
      'Stand tall holding the weights at your sides, palms facing forward.',
      'Keep your elbows close to your ribs.',
      'Curl the weights up toward your shoulders.',
      'Squeeze, then lower slowly until your arms are straight.',
    ],
    tips: ['Elbows stay still; don’t swing.', 'Lower slower than you lift.'],
    safety: ['If you need to lean back, the weight is too heavy.'],
  },
  {
    title: 'Hammer curl',
    needs: 'dumbbells',
    gear: 'Two dumbbells',
    match: ['hammer curl', 'dumbbell hammer curl'],
    steps: [
      'Stand tall with dumbbells at your sides, palms facing in.',
      'Curl the weights up, keeping palms facing each other.',
      'Squeeze at the top.',
      'Lower slowly.',
    ],
    tips: ['Elbows pinned to your sides.', 'No swinging.'],
    safety: ['Stop if your elbows ache.'],
  },
  {
    title: 'Shrug',
    needs: 'dumbbells',
    gear: 'Dumbbells or a barbell',
    match: ['shrug'],
    steps: [
      'Stand tall holding the weights at your sides.',
      'Lift your shoulders straight up toward your ears.',
      'Hold for a second.',
      'Lower slowly.',
    ],
    tips: ['Straight up and down; don’t roll your shoulders.', 'Arms stay straight.'],
    safety: ['Keep your neck relaxed.'],
  },

  // Press (shoulders)
  {
    title: 'Seated dumbbell shoulder press',
    image: require('../../assets/guides/seated-dumbbell-shoulder-press.png'),
    imageAlt:
      'Start: sitting against an upright bench, a dumbbell in each hand at shoulder height, palms facing forward. Finish: both dumbbells pressed straight up, arms nearly straight.',
    imageAlsoFor: ['seated dumbbell overhead press'],
    needs: 'dumbbells',
    gear: 'Two dumbbells and a bench with back support',
    match: ['shoulder press', 'dumbbell shoulder press', 'seated shoulder press', 'seated dumbbell shoulder press', 'overhead press', 'dumbbell press', 'dumbbell ohp', 'kettlebell ohp'],
    steps: [
      'Set the bench upright and sit with your back against it.',
      'Lift the dumbbells to shoulder height, palms facing forward.',
      'Brace your stomach and keep your ribs down.',
      'Press the dumbbells straight up until your arms are nearly straight.',
      'Lower slowly back to shoulder height.',
    ],
    tips: ['Don’t arch your back off the pad.', 'Wrists stay stacked over your elbows.'],
    safety: ['Skip or go very light if your shoulder pinches.', 'Bring the dumbbells to your thighs before standing.'],
  },
  {
    title: 'Barbell overhead press',
    needs: 'gym',
    gear: 'Barbell and rack',
    match: ['military press', 'barbell overhead press', 'standing press', 'barbell press overhead', 'ohp !dumbbell !kettlebell !machine', 'smith ohp'],
    steps: [
      'Set the bar at shoulder height in the rack.',
      'Grip just outside your shoulders and lift it onto the front of your shoulders.',
      'Step back, feet hip width apart. Squeeze your glutes and brace.',
      'Press the bar straight up, moving your head back slightly to let it pass.',
      'Finish with the bar over the middle of your head, then lower to your shoulders.',
    ],
    tips: ['Squeeze your glutes so you don’t lean back.', 'Bar travels in a straight line.'],
    safety: ['Start with the empty bar.', 'Don’t arch your lower back.'],
  },
  {
    title: 'Machine shoulder press',
    needs: 'gym',
    gear: 'Shoulder press machine',
    match: ['machine shoulder press', 'shoulder press machine', 'seated machine shoulder press', 'machine ohp !smith'],
    steps: [
      'Set the seat so the handles are at about shoulder height.',
      'Sit with your back against the pad.',
      'Press the handles up until your arms are nearly straight.',
      'Lower slowly to shoulder height.',
    ],
    tips: ['Back stays on the pad.', 'Don’t shrug up toward your ears.'],
    safety: ['Use light weight if your shoulders are sensitive.'],
  },
  {
    title: 'Lateral raise',
    image: require('../../assets/guides/lateral-raise.png'),
    imageAlt:
      'Start: standing tall with a dumbbell at each side. Finish: both arms raised out to the sides, level with the shoulders.',
    imageAlsoFor: ['dumbbell lateral raise', 'dumbbell side raise', 'standing dumbbell lateral raise'],
    needs: 'dumbbells',
    gear: 'Light dumbbells (or a cable)',
    match: ['lateral raise', 'side raise', 'dumbbell lateral raise', 'side lateral raise', 'lat raise'],
    steps: [
      'Stand tall holding light dumbbells at your sides.',
      'Keep a slight bend in your elbows.',
      'Raise your arms out to the sides until they’re level with your shoulders.',
      'Pause, then lower slowly.',
    ],
    tips: ['Lead with your elbows.', 'Stop at shoulder height.'],
    safety: ['Go light; heavier weights make you swing.'],
  },
  {
    title: 'Front raise',
    needs: 'dumbbells',
    gear: 'Light dumbbells or a plate',
    match: ['front raise'],
    steps: [
      'Stand tall with weights in front of your thighs.',
      'Raise them straight in front of you to shoulder height.',
      'Pause, then lower slowly.',
    ],
    tips: ['Soft elbows.', 'No leaning back.'],
    safety: ['Keep it light.'],
  },
  {
    title: 'Pike push-up',
    image: require('../../assets/guides/pike-push-up.png'),
    imageAlt:
      'Start: hands and feet on the floor, hips high, like an upside-down V, arms straight. Finish: elbows bent, the top of the head lowered toward the floor, hips still high.',
    needs: 'bodyweight',
    gear: 'Nothing',
    match: ['pike', 'pike pushup'],
    steps: [
      'Start in a push-up position, then walk your feet in and lift your hips high, like an upside-down V.',
      'Hands shoulder width apart.',
      'Bend your elbows to lower the top of your head toward the floor.',
      'Push back up to straight arms.',
    ],
    tips: ['Hips stay high.', 'Elbows angle back, not straight out.'],
    safety: ['Lower slowly; don’t bump your head.', 'Skip if your shoulders hurt.'],
  },
  {
    title: 'Wall slide',
    image: require('../../assets/guides/wall-slide.png'),
    imageAlt:
      'Start: standing with the back against a wall, arms in a goalpost shape with the backs of the hands on the wall. Finish: both arms slid up the wall, nearly straight.',
    needs: 'bodyweight',
    gear: 'A wall',
    match: ['wall slide', 'wall angel'],
    steps: [
      'Stand with your back against a wall, feet a few inches out.',
      'Raise your arms into a goalpost shape, backs of your hands on the wall.',
      'Slide your arms up the wall as high as you can while keeping contact.',
      'Slide them back down to the goalpost.',
    ],
    tips: ['Lower back stays near the wall.', 'Move slowly.'],
    safety: ['Only go as high as feels comfortable.'],
  },
  {
    title: 'Landmine press',
    needs: 'gym',
    gear: 'A barbell in a landmine or corner',
    match: ['landmine', 'landmine press'],
    steps: [
      'Wedge one end of a barbell in a landmine or a corner.',
      'Hold the other end at your shoulder with one hand.',
      'Stand in a split stance and brace.',
      'Press the bar up and forward until your arm is straight.',
      'Lower slowly. Switch sides after your reps.',
    ],
    tips: ['Ribs down.', 'Reach forward at the top.'],
    safety: ['Make sure the bar end can’t slide out.'],
  },

  // Core
  {
    title: 'Plank',
    image: require('../../assets/guides/plank.png'),
    imageAlt:
      'Start: forearms on the floor with elbows under the shoulders, knees resting on the mat. Finish: up on the toes, body in one straight line from head to heels.',
    imageAlsoFor: ['forearm plank', 'front plank'],
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['plank', 'front plank', 'forearm plank'],
    steps: [
      'Place your forearms on the floor, elbows under your shoulders.',
      'Step your feet back so you’re on your toes.',
      'Make a straight line from your head to your heels.',
      'Squeeze your glutes and tighten your stomach.',
      'Breathe steadily and hold for the time in your plan.',
    ],
    tips: ['Push the floor away with your forearms.', 'Don’t let your hips sag or pike up.'],
    safety: ['Drop to your knees if your lower back starts to ache.'],
  },
  {
    title: 'Side plank',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['side plank'],
    steps: [
      'Lie on your side with your elbow under your shoulder.',
      'Stack your feet, or bend your knees for an easier version.',
      'Lift your hips until your body is a straight line.',
      'Hold for the time in your plan, then switch sides.',
    ],
    tips: ['Push your hips up toward the ceiling.', 'Keep your head in line.'],
    safety: ['Stop if your shoulder hurts.'],
  },
  {
    title: 'Dead bug',
    image: require('../../assets/guides/dead-bug.png'),
    imageAlt:
      'Start: lying on the back, both arms reaching up, knees above the hips and bent at a right angle. Finish: one arm lowered overhead and the opposite leg stretched out low, the other arm and leg still up.',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['dead bug', 'deadbug'],
    steps: [
      'Lie on your back with arms reaching up toward the ceiling.',
      'Lift your knees above your hips, bent at a right angle.',
      'Press your lower back into the floor.',
      'Slowly lower one arm overhead and the opposite leg toward the floor.',
      'Bring them back, then switch sides. Each side counts as one rep.',
    ],
    tips: ['Lower back stays glued to the floor.', 'Move slowly and breathe out as you reach.'],
    safety: ['Make the move smaller if your back lifts.'],
  },
  {
    title: 'Bird dog',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['bird dog', 'birddog'],
    steps: [
      'Start on hands and knees, hands under shoulders, knees under hips.',
      'Tighten your stomach.',
      'Reach one arm forward and the opposite leg back until both are straight.',
      'Hold for a second, then return.',
      'Switch sides.',
    ],
    tips: ['Hips stay level.', 'Reach long, not high.'],
    safety: ['Pad your knees.'],
  },
  {
    title: 'Crunch',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['crunch', 'sit up', 'situp', 'ab crunch', 'curl up'],
    steps: [
      'Lie on your back, knees bent, feet flat.',
      'Cross your arms over your chest or lightly touch your ears.',
      'Tighten your stomach and curl your shoulders off the floor.',
      'Pause, then lower slowly.',
    ],
    tips: ['Don’t pull on your head.', 'Breathe out as you curl up.'],
    safety: ['Small range is fine; stop if your neck strains.'],
  },
  {
    title: 'Pallof press',
    needs: 'gym',
    gear: 'Cable machine or a band',
    match: ['pallof', 'pallof press', 'anti rotation'],
    steps: [
      'Set the cable at chest height and stand sideways to it.',
      'Hold the handle at your chest with both hands.',
      'Step away until you feel tension.',
      'Press the handle straight out in front of you, resisting the twist.',
      'Hold for a second, bring it back. Switch sides after your reps.',
    ],
    tips: ['Hips and shoulders stay facing forward.', 'Squeeze your glutes.'],
    safety: ['Start light; it’s harder than it looks.'],
  },
  {
    title: 'Knee raise',
    needs: 'bodyweight',
    gear: 'A mat, bench or a hanging bar',
    match: ['knee raise', 'leg raise', 'hanging knee raise', 'hanging leg raise', 'lying leg raise', 'captain chair'],
    steps: [
      'Lie on your back with hands under your hips, or hang from a bar or captain’s chair.',
      'Tighten your stomach.',
      'Bring your knees up toward your chest.',
      'Lower your legs slowly without swinging.',
    ],
    tips: ['Slow on the way down.', 'Tilt your hips up at the top.'],
    safety: ['Keep your lower back down if lying; stop if it arches.'],
  },
  {
    title: 'Mountain climber',
    needs: 'bodyweight',
    gear: 'Nothing',
    match: ['mountain climber'],
    steps: [
      'Start in a high push-up position.',
      'Drive one knee toward your chest.',
      'Switch legs, bringing the other knee in as the first goes back.',
      'Keep alternating at a steady pace.',
    ],
    tips: ['Hips low and steady.', 'Shoulders over your hands.'],
    safety: ['Slow it down if your wrists or back complain.'],
  },
  {
    title: 'Farmer carry',
    needs: 'dumbbells',
    gear: 'Two dumbbells or kettlebells',
    match: ['carry', 'farmer', 'farmer carry', 'farmers walk', 'suitcase carry'],
    steps: [
      'Stand between two weights, squat down and pick them up with a flat back.',
      'Stand tall, shoulders back and down.',
      'Walk with short, steady steps for the distance or time in your plan.',
      'Squat down to set them down safely.',
    ],
    tips: ['Don’t lean to either side.', 'Grip tight and breathe.'],
    safety: ['Clear your path first.', 'Set the weights down before your grip gives out.'],
  },
  {
    title: 'Superman',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['superman'],
    steps: [
      'Lie face down with arms stretched overhead.',
      'Squeeze your glutes and lift your arms, chest and legs a few inches.',
      'Hold for a second or two.',
      'Lower slowly.',
    ],
    tips: ['Keep your neck long; look at the floor.', 'Small lift is plenty.'],
    safety: ['Skip it if it pinches your lower back.'],
  },
  {
    title: 'Burpee',
    needs: 'bodyweight',
    gear: 'Nothing',
    match: ['burpee'],
    steps: [
      'Stand tall, then squat and put your hands on the floor.',
      'Step or jump your feet back into a push-up position.',
      'Step or jump your feet back in toward your hands.',
      'Stand up, adding a small jump if you like.',
    ],
    tips: ['Stepping instead of jumping is fine.', 'Keep a steady rhythm.'],
    safety: ['Skip the jump if your knees are sore.'],
  },
  {
    title: 'Jumping jack',
    needs: 'bodyweight',
    gear: 'Nothing',
    match: ['jumping jack', 'star jump'],
    steps: [
      'Stand with feet together and arms at your sides.',
      'Jump your feet out wide as you raise your arms overhead.',
      'Jump back to the start.',
      'Repeat at a steady pace.',
    ],
    tips: ['Land softly on the balls of your feet.'],
    safety: ['Step side to side instead of jumping if you need low impact.'],
  },
  // Added with the coverage test: common beginner moves that had no guide of their own.
  {
    title: 'Sumo deadlift',
    needs: 'dumbbells',
    gear: 'One kettlebell or dumbbell, or a barbell',
    match: ['sumo deadlift', 'kettlebell sumo deadlift', 'dumbbell sumo deadlift', 'barbell sumo deadlift'],
    steps: [
      'Stand with your feet wider than your shoulders, toes turned out a little. A barbell sits over the middle of your feet; a kettlebell or dumbbell sits on the floor between them.',
      'Push your hips back and bend your knees until you can grip the weight with straight arms, hands inside your knees.',
      'Back flat, chest up. Take a breath and brace your stomach.',
      'Push the floor away and stand tall, keeping the weight close to your body.',
      'Lower it the same way: hips back first, then bend your knees.',
    ],
    tips: ['Knees follow the line of your toes.', 'Arms stay straight; your legs do the lifting.'],
    safety: [
      'Never round your lower back to reach the weight.',
      'If you can’t reach a low dumbbell or kettlebell with a flat back, raise it on a step or a weight plate.',
      'Start light; form first, weight later.',
    ],
  },
  {
    title: 'Good morning',
    needs: 'bodyweight',
    gear: 'Nothing (a light bar if your plan lists a weight)',
    match: ['good morning', 'bodyweight good morning', 'barbell good morning'],
    not: ['smith', 'machine', 'cable'],
    steps: [
      'Stand with feet hip width apart, hands across your chest or lightly behind your head.',
      'If your plan lists a weight, rest the bar across your upper back, not on your neck, and hold it with both hands. Start with no weight or a light bar.',
      'Unlock your knees with a slight bend, and keep them there.',
      'Brace your stomach and push your hips straight back, letting your chest tip forward.',
      'Stop when you feel a stretch in the backs of your legs, or when your back wants to round.',
      'Squeeze your glutes and bring your hips forward to stand tall.',
    ],
    tips: ['The movement comes from your hips, not your waist.', 'Keep your back flat and your neck in line with it.'],
    safety: ['Learn it with no weight first.', 'Skip it or stay with no weight if your lower back hurts.'],
  },
  {
    title: 'Lateral lunge',
    needs: 'bodyweight',
    gear: 'Nothing (a dumbbell optional)',
    match: ['lateral lunge', 'side lunge', 'dumbbell lateral lunge'],
    steps: [
      'Stand tall with your feet together and toes pointing forward.',
      'Take a big step out to one side.',
      'Sit your hips back and bend that knee, keeping the other leg straight.',
      'Keep both feet flat and your chest up.',
      'Push off the bent leg to come back to the start. Switch sides after your reps, or alternate.',
    ],
    tips: ['The bent knee follows the line of your toes.', 'Sit back as if reaching for a chair behind you.'],
    safety: ['Only go as low as is comfortable for your knees and inner thighs.', 'Take a smaller step if you feel a pull in your groin.'],
  },
  {
    title: 'Squat jump',
    needs: 'bodyweight',
    gear: 'Nothing (these steps are for the no-weight version)',
    match: ['squat jump', 'jump squat', 'jumping squat', 'dumbbell jump squat'],
    steps: [
      'Stand with feet shoulder width apart.',
      'Sit your hips back and down into a shallow squat, arms back.',
      'Push through your whole foot and jump a few inches off the floor.',
      'Land softly on the balls of your feet, then let your heels come down and your knees bend.',
      'Reset your feet before the next rep.',
    ],
    tips: ['A small, quiet jump is plenty.', 'Knees follow your toes when you land.'],
    safety: ['Do bodyweight squats instead if your knees, hips or ankles are sore.', 'Stop when your landings get heavy or sloppy.'],
  },
  {
    title: 'Donkey kick',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['donkey kick', 'donkey kickback', 'quadruped kickback', 'quadruped hip extension'],
    not: ['cable', 'smith', 'machine'],
    steps: [
      'Get on all fours, hands under your shoulders and knees under your hips.',
      'Tighten your stomach so your back stays flat.',
      'Keeping the knee bent, lift one leg until your thigh is about level with your back.',
      'Squeeze your glute at the top for a second.',
      'Lower the knee slowly. Switch sides after your reps.',
    ],
    tips: ['Hips stay square to the floor.', 'Move slowly; don’t swing the leg.'],
    safety: ['Stop lifting before your lower back arches.', 'Pad your knees.'],
  },
  {
    title: 'Clamshell',
    needs: 'bodyweight',
    gear: 'A mat (a small band above your knees optional)',
    match: ['clamshell', 'clam shell', 'clam', 'band clamshell'],
    steps: [
      'Lie on your side with your hips and knees bent and your feet together.',
      'Rest your head on your lower arm and stack your hips one above the other.',
      'Keeping your feet touching, lift your top knee as far as you can without your hips rolling back.',
      'Pause, then lower the knee slowly.',
      'Finish your reps, then switch sides.',
    ],
    tips: ['Hips stay stacked; only the top leg moves.', 'A small range done slowly is right.'],
    safety: ['Stop if you feel pinching in your hip.'],
  },
  {
    title: 'Side-lying leg raise',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['side lying leg raise', 'side leg raise', 'side lying hip abduction', 'side lying leg lift', 'side leg lift'],
    steps: [
      'Lie on your side with your legs straight and stacked, head resting on your lower arm.',
      'Bend your bottom knee a little for balance if you need to.',
      'Keeping your top leg straight and toes pointing forward, lift it to about hip height.',
      'Pause, then lower it slowly.',
      'Finish your reps, then switch sides.',
    ],
    tips: ['Lead with your heel, not your toes.', 'Don’t let your hips roll backward.'],
    safety: ['Stay in a range that is comfortable for your hip.'],
  },
  {
    title: 'Lateral band walk',
    needs: 'gym',
    gear: 'A small loop band',
    match: ['lateral band walk', 'band walk', 'monster walk', 'band side step', 'lateral walk !treadmill !bear !plank', 'band lateral walk'],
    steps: [
      'Check the band for nicks or tears, then put it around your legs just above your knees.',
      'Stand with feet hip width apart, knees slightly bent, hips pushed back a little.',
      'Step one foot out to the side against the band.',
      'Bring the other foot in slowly, keeping some tension on the band.',
      'Take the steps your plan asks for one way, then come back the other way.',
    ],
    tips: ['Toes point forward the whole time.', 'Stay low and keep your steps small.'],
    safety: ['Don’t let your knees cave inward.', 'Use a lighter band if you can’t control the step back in.'],
  },
  {
    title: 'Band pull-apart',
    needs: 'gym',
    gear: 'A light resistance band',
    match: ['pull apart', 'band pull apart', 'resistance band pull apart'],
    steps: [
      'Check the band for nicks or tears.',
      'Stand tall and hold the band in front of your chest with straight arms, hands shoulder width apart.',
      'Pull your hands apart, squeezing your shoulder blades together, until the band reaches your chest.',
      'Pause for a second.',
      'Bring your hands back together slowly.',
    ],
    tips: ['Keep your shoulders down, away from your ears.', 'Ribs stay down; don’t lean back.'],
    safety: ['Never let go of a stretched band.', 'Keep the band away from your face.'],
  },
  {
    title: 'Chest-supported dumbbell row',
    needs: 'gym',
    gear: 'Two dumbbells and an adjustable bench',
    match: ['chest supported dumbbell row', 'incline dumbbell row', 'incline bench dumbbell row', 'incline bench row', 'incline row'],
    steps: [
      'Set the bench to a low incline, about a third of the way up.',
      'Lie face down on it with your chest on the pad and your feet on the floor.',
      'Let the dumbbells hang straight down, palms facing each other.',
      'Pull your elbows back toward your hips, squeezing your shoulder blades together.',
      'Lower the dumbbells slowly until your arms are straight.',
    ],
    tips: ['Chest stays on the pad the whole time.', 'Keep your neck long; look at the floor.'],
    safety: ['Make sure the bench is locked in place before you lie on it.', 'Set the dumbbells down before you get up.'],
  },
  {
    title: 'Straight-arm pulldown',
    needs: 'gym',
    gear: 'Cable machine with a bar or rope',
    match: ['straight arm pulldown', 'straight arm lat pulldown', 'straight arm pushdown', 'straight arm cable pulldown'],
    steps: [
      'Set the pulley at the top and pick a light weight.',
      'Hold the bar with straight arms at about eye height, and take a step back.',
      'Lean forward a little from your hips, knees soft, stomach braced.',
      'Keeping your arms straight, sweep the bar down in an arc to your thighs.',
      'Let it rise slowly back to eye height.',
    ],
    tips: ['Elbows stay almost straight; your shoulders do the moving.', 'Keep your ribs down; don’t arch your back.'],
    safety: ['Use much less weight than a lat pulldown.', 'Stop if your shoulder pinches.'],
  },
  {
    title: 'Arnold press',
    needs: 'dumbbells',
    gear: 'Two light dumbbells and a seat with back support',
    match: ['arnold press', 'arnold', 'dumbbell arnold press', 'seated arnold press'],
    steps: [
      'Sit tall with your back supported and feet flat.',
      'Hold the dumbbells in front of your shoulders, palms facing you.',
      'Brace your stomach.',
      'Press the dumbbells up, turning your palms to face forward as they rise.',
      'Lower slowly, turning your palms back toward you.',
    ],
    tips: ['Turn and press in one smooth motion.', 'Don’t arch your lower back.'],
    safety: ['Start lighter than your normal shoulder press.', 'Stop if your shoulder pinches.'],
  },
  {
    title: 'Triceps kickback',
    needs: 'dumbbells',
    gear: 'One light dumbbell and a bench or chair',
    match: ['tricep kickback', 'triceps kickback', 'dumbbell kickback !glute !donkey', 'dumbbell tricep kickback', 'dumbbell triceps kickback'],
    steps: [
      'Put one hand on a bench or chair and lean forward with a flat back.',
      'Hold the dumbbell in the other hand, upper arm tucked against your side, elbow bent.',
      'Straighten your arm behind you until it is in line with your body.',
      'Pause for a second.',
      'Bend the elbow slowly back to the start. Switch sides after your reps.',
    ],
    tips: ['Your upper arm stays still; only your forearm moves.', 'Don’t swing the weight.'],
    safety: ['Use a light weight.', 'Stop if your elbow hurts.'],
  },
  {
    title: 'Russian twist',
    needs: 'bodyweight',
    gear: 'A mat (a light weight optional)',
    match: ['russian twist', 'seated twist !machine !cable !torso !spinal !stretch'],
    steps: [
      'Sit on the floor with your knees bent and heels on the floor.',
      'Lean back a little with a straight back until you feel your stomach working.',
      'Clasp your hands, or hold a light weight, in front of your chest.',
      'Turn your shoulders slowly to one side, then to the other.',
      'One turn to each side is one rep unless your plan says otherwise.',
    ],
    tips: ['Turn from your ribs, not just your arms.', 'Keep your chest lifted.'],
    safety: ['Keep your heels down to make it easier on your back.', 'Skip it if twisting hurts your lower back.'],
  },
  {
    title: 'Bicycle crunch',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['bicycle crunch', 'bicycle kick', 'air bicycle', 'lying bicycle'],
    only: ['bicycle'],
    steps: [
      'Lie on your back with your fingertips lightly behind your ears.',
      'Lift your knees over your hips and curl your shoulders off the floor.',
      'Straighten one leg as you turn your opposite shoulder toward the bent knee.',
      'Switch sides in a slow pedaling motion.',
    ],
    tips: ['Slow is harder and better.', 'Elbows stay wide; don’t pull on your head.'],
    safety: ['Keep your lower back on the floor; hold your legs higher if it lifts.', 'Stop if your neck strains.'],
  },
  {
    title: 'Reverse crunch',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['reverse crunch'],
    steps: [
      'Lie on your back with your arms by your sides, palms down.',
      'Lift your knees over your hips, knees bent.',
      'Tighten your stomach and curl your hips a little off the floor, bringing your knees toward your chest.',
      'Lower your hips slowly.',
    ],
    tips: ['Use your stomach, not a swing of your legs.', 'A small lift is plenty.'],
    safety: ['Stop if your lower back arches or hurts.'],
  },
  {
    title: 'Hollow hold',
    needs: 'bodyweight',
    gear: 'A mat',
    match: ['hollow hold', 'hollow body hold', 'hollow body', 'hollow'],
    not: ['rock'],
    steps: [
      'Lie on your back with your knees pulled in over your hips.',
      'Press your lower back into the floor and lift your head and shoulders a little.',
      'Reach your arms toward your feet.',
      'If your back stays down, slowly straighten your legs toward the ceiling, then lower them only as far as your back stays flat.',
      'Hold for the time in your plan, breathing steadily.',
    ],
    tips: ['Lower back stays pressed into the floor the whole time.', 'Knees bent is a fine place to stay.'],
    safety: ['Bring your knees back in as soon as your back lifts off the floor.', 'Stop if your neck strains.'],
  },
  {
    title: 'Cable woodchop',
    needs: 'gym',
    gear: 'Cable machine with one handle (or a band)',
    match: ['woodchop', 'wood chop', 'woodchopper', 'cable chop', 'cable woodchop', 'band woodchop'],
    not: ['dumbbell', 'kettlebell', 'medicine', 'plate'],
    steps: [
      'Set the pulley at about shoulder height and pick a light weight.',
      'Stand sideways to the machine, feet shoulder width apart, and hold the handle with both hands.',
      'Step away until there’s tension on the cable. Brace your stomach.',
      'With arms nearly straight, pull the handle across your body to the far side, turning your shoulders and letting the foot nearer the machine pivot.',
      'Return slowly. Switch sides after your reps.',
    ],
    tips: ['Hips and shoulders turn together.', 'Control the way back.'],
    safety: ['Start light; it’s harder than it looks.', 'Skip it if twisting hurts your lower back.'],
  },
];

// ---------- General fallbacks ----------

type Kind = 'machine' | 'cable' | 'barbell' | 'dumbbell' | 'band' | 'bodyweight';

const GENERAL: Record<Kind, Omit<ExerciseGuide, 'title' | 'general'>> = {
  machine: {
    gear: 'The machine',
    steps: [
      'Read the diagram sticker on the machine; it shows the move.',
      'Adjust the seat and pads so the joint you’re moving lines up with the machine’s pivot (often a colored dot).',
      'Set the pin to a light weight.',
      'Sit or stand tall, grip the handles, and brace your stomach.',
      'Move slowly through a comfortable range, about 2 seconds each way.',
      'Return the weight under control so the stack doesn’t slam.',
    ],
    tips: ['Smooth and slow beats heavy and jerky.', 'Breathe out as you push or pull.'],
    safety: ['Stop if you feel sharp pain.', 'Ask gym staff to show you the setup if it isn’t clear.'],
  },
  cable: {
    gear: 'Cable machine',
    steps: [
      'Set the pulley height and attach the handle the move needs.',
      'Pick a light weight with the pin.',
      'Step out until there’s tension on the cable, and set your feet.',
      'Brace your stomach and stand tall.',
      'Pull or press slowly, then let the weight return under control.',
    ],
    tips: ['Don’t let the weight stack touch down mid-set.', 'Keep your body still; only the working joint moves.'],
    safety: ['Stop if you feel sharp pain.'],
  },
  barbell: {
    gear: 'Barbell',
    steps: [
      'Practice the move with an empty bar first.',
      'Set up with feet planted and a firm grip.',
      'Take a breath and brace your stomach before each rep.',
      'Move the bar slowly and under control.',
      'Rack or set the bar down carefully when done.',
    ],
    tips: ['Keep your back flat.', 'Bar stays close to your body.'],
    safety: ['Use safety arms or a spotter for anything over your body.', 'Stop if you feel sharp pain.'],
  },
  dumbbell: {
    gear: 'Dumbbells or a kettlebell',
    steps: [
      'Pick a light weight you could lift many more times than your plan asks.',
      'Get into position with feet planted and your back flat.',
      'Brace your stomach.',
      'Move the weight slowly, about 2 seconds each way.',
      'Set it down with control when you’re done.',
    ],
    tips: ['Keep your wrists straight.', 'Breathe out on the hard part.'],
    safety: ['Stop if you feel sharp pain.'],
  },
  band: {
    gear: 'A resistance band',
    steps: [
      'Check the band for nicks or tears.',
      'Anchor it firmly, or stand on it, as the move needs.',
      'Step to where there’s light tension.',
      'Move slowly, and control the band on the way back.',
    ],
    tips: ['Step further away for more resistance.'],
    safety: ['Never let go of a stretched band.'],
  },
  bodyweight: {
    gear: 'Nothing special',
    steps: [
      'Clear some space and get into the starting position.',
      'Tighten your stomach and stand or sit tall.',
      'Move slowly through a comfortable range.',
      'Pause briefly at the hardest point.',
      'Return to the start with control, and breathe steadily.',
    ],
    tips: ['Quality reps over fast reps.'],
    safety: ['Stop if you feel sharp pain or dizziness.'],
  },
};

function kindOf(words: Set<string>): Kind {
  if (words.has('machine') || words.has('smith') || words.has('seated')) return 'machine';
  if (words.has('cable') || words.has('rope')) return 'cable';
  if (words.has('barbell') || words.has('bar') || words.has('ez')) return 'barbell';
  if (words.has('dumbbell') || words.has('kettlebell') || words.has('weighted')) return 'dumbbell';
  if (words.has('band') || words.has('resistance')) return 'band';
  return 'bodyweight';
}

// ---------- Matching ----------

/** Lowercase words with spelling variants folded together ("Push-ups" -> "pushup"). */
export function normalizeWords(text: string): string[] {
  const t = text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\b(push|pull|step|sit|chin|press)[\s-]?ups?\b/g, '$1up')
    .replace(/\bpull[\s-]?downs?\b/g, 'pulldown')
    .replace(/\bpush[\s-]?downs?\b/g, 'pushdown')
    .replace(/\bdb\b/g, 'dumbbell')
    .replace(/\bkb\b/g, 'kettlebell')
    .replace(/\bbb\b/g, 'barbell')
    .replace(/\b(?:flyes?|flies)\b/g, 'fly')
    .replace(/\bbanded\b/g, 'band')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!t) return [];
  // Fold simple plurals so "raises" matches "raise", "lunges" matches "lunge" and "presses" matches "press".
  return t.split(' ').map((w) => {
    if (w.length > 4 && /(?:ss|ch|sh|x)es$/.test(w)) return w.slice(0, -2);
    return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
  });
}

type Pattern = { entry: Entry; words: string[]; not: string[]; whole: boolean };

function toPattern(entry: Entry, group: string, whole: boolean): Pattern {
  const parts = group.split(/\s+/);
  const not = [...(entry.not ?? []), ...parts.filter((w) => w.startsWith('!')).map((w) => w.slice(1))];
  return { entry, words: normalizeWords(parts.filter((w) => !w.startsWith('!')).join(' ')), not: not.flatMap(normalizeWords), whole };
}

const PATTERNS: Pattern[] = LIBRARY.flatMap((entry) => [
  ...[entry.title, ...entry.match].map((m) => toPattern(entry, m, false)),
  ...(entry.only ?? []).map((m) => toPattern(entry, m, true)),
]);

function bestEntry(name: string): Entry | null {
  const words = normalizeWords(name);
  const set = new Set(words);
  const joined = words.join(' ');
  let best: { entry: Entry; score: number } | null = null;
  for (const p of PATTERNS) {
    if (!p.words.length || !p.words.every((w) => set.has(w))) continue;
    if (p.not.some((w) => set.has(w))) continue;
    const exact = p.words.join(' ') === joined;
    if (p.whole && !exact) continue;
    // Exact names win outright; otherwise more words is more specific.
    const score = exact ? 1000 : p.words.length;
    if (!best || score > best.score) best = { entry: p.entry, score };
  }
  return best?.entry ?? null;
}

const sameMove = (a: string, b: string) => normalizeWords(a).join(' ') === normalizeWords(b).join(' ');

/**
 * The picture for a name, only when it shows that exact move. A name that was
 * matched to the guide by some of its words still gets the steps, but no
 * picture: a picture of a different move is worse than none.
 */
function pictureFor(entry: Entry, name: string): Pick<ExerciseGuide, 'image' | 'imageAlt'> {
  const version = entry.versions?.find((v) => v.names.some((n) => sameMove(n, name)));
  if (version) return { image: version.image, imageAlt: version.imageAlt };
  if (!entry.image || ![entry.title, ...(entry.imageAlsoFor ?? [])].some((n) => sameMove(n, name))) return {};
  // The picture and its description only ever travel together.
  return { image: entry.image, ...(entry.imageAlt ? { imageAlt: entry.imageAlt } : {}) };
}

/**
 * The how-to guide for a strength move. Always returns something: a written
 * guide when the name matches one, otherwise general steps for its equipment.
 * Val's cue for the move, when given, is added as the first form tip.
 */
export function guideFor(name: string, cue?: string | null): ExerciseGuide {
  const title = name.trim() || 'Exercise';
  const cueTip = cue?.trim();
  const entry = bestEntry(title);
  if (entry) {
    return {
      title,
      gear: entry.gear,
      steps: entry.steps,
      tips: withCue(entry.tips, cueTip),
      safety: entry.safety,
      ...pictureFor(entry, title),
    };
  }
  const general = GENERAL[kindOf(new Set(normalizeWords(title)))];
  return { ...general, title, tips: withCue(general.tips, cueTip), general: true };
}

function withCue(tips: string[], cue: string | undefined): string[] {
  if (!cue) return tips;
  const lower = cue.toLowerCase();
  return [cue, ...tips.filter((t) => t.toLowerCase() !== lower)];
}

/** True when a written guide (not just general steps) exists for the name. */
export function hasWrittenGuide(name: string): boolean {
  return bestEntry(name) !== null;
}

/** The title of the written guide a name resolves to, or null when it only gets general steps. */
export function guideTitleFor(name: string): string | null {
  return bestEntry(name)?.title ?? null;
}

/** Every written guide's title, for tests and a future browse screen. */
export const GUIDE_TITLES: string[] = LIBRARY.map((e) => e.title);

/**
 * Written guides grouped by the least equipment they need, in library order.
 * This is the one source for the names Val is asked to use: the server keeps
 * a checked-in copy (functions/src/guide-names.ts) and a test fails when the
 * two differ.
 */
export const GUIDE_TITLES_BY_NEED: Record<Equipment, string[]> = {
  bodyweight: LIBRARY.filter((e) => e.needs === 'bodyweight').map((e) => e.title),
  dumbbells: LIBRARY.filter((e) => e.needs === 'dumbbells').map((e) => e.title),
  gym: LIBRARY.filter((e) => e.needs === 'gym').map((e) => e.title),
};

/** How well a plan's strength exercises are covered by written guides. */
export type GuideCoverage = {
  /** Strength exercises in the plan, counting each name once. */
  total: number;
  /** How many of those names resolve to a written guide. */
  specific: number;
  /** The names that only get general steps, in plan order. */
  general: string[];
};

/**
 * Which of a plan's strength exercises have a written guide and which fall
 * back to general steps. Cardio is left out: every cardio machine has a guide.
 * Names are compared as written, so two spellings of one move count twice.
 * Nothing here changes the plan: the coach's choice of exercise stands.
 */
export function planGuideCoverage(plan: Pick<WeeklyPlan, 'days'> | null | undefined): GuideCoverage {
  const names = new Set<string>();
  for (const day of plan?.days ?? []) for (const e of day.exercises ?? []) if (e?.name?.trim()) names.add(e.name.trim());
  const general = [...names].filter((n) => !hasWrittenGuide(n));
  return { total: names.size, specific: names.size - general.length, general };
}

// ---------- Cardio ----------

const CARDIO: Record<CardioMachine, Omit<ExerciseGuide, 'title' | 'general'>> = {
  treadmill: {
    gear: 'Treadmill',
    steps: [
      'Clip the safety key to your clothing before you start.',
      'Stand on the side rails, press Start, and step onto the belt at a slow walk.',
      'Raise the speed a little at a time until you reach your pace.',
      'If your plan gives an incline, raise it once you’re walking steadily.',
      'Walk tall, looking ahead, with arms swinging naturally.',
      'For the last 2 to 3 minutes, lower the incline and speed to cool down, then press Stop.',
    ],
    tips: ['You should be able to talk in short sentences.', 'Let go of the rails on an incline walk if you can; holding on makes it easier than it looks.'],
    safety: ['Wait for the belt to stop fully before stepping off.', 'Stop if you feel dizzy, faint or have chest pain.'],
  },
  bike: {
    gear: 'Stationary bike',
    steps: [
      'Set the seat so your knee is slightly bent when the pedal is at the bottom.',
      'Set the handlebars so you can reach them with a relaxed back.',
      'Strap your feet into the pedals.',
      'Start pedaling at a light resistance for 2 to 3 minutes to warm up.',
      'Raise the resistance to your working effort for the time in your plan.',
      'Finish with 2 minutes of easy pedaling.',
    ],
    tips: ['Keep a smooth, steady pedal stroke.', 'Relax your shoulders and grip.'],
    safety: ['Seat too low strains your knees; raise it if they ache.', 'Stop if you feel dizzy or have chest pain.'],
  },
  elliptical: {
    gear: 'Elliptical',
    steps: [
      'Hold the fixed handles and step onto the pedals one foot at a time.',
      'Start moving at a slow, easy pace to warm up.',
      'Grab the moving handles once you feel steady.',
      'Raise the resistance or incline to your working effort.',
      'Push and pull with your arms as your legs move.',
      'Slow down for the last 2 minutes, then wait for the pedals to stop before stepping off.',
    ],
    tips: ['Keep your whole foot on the pedal.', 'Stand tall; don’t lean on the handles.'],
    safety: ['Stop if you feel dizzy or have chest pain.'],
  },
  rower: {
    gear: 'Rowing machine',
    steps: [
      'Sit on the seat and strap your feet in so the strap crosses the widest part of your foot.',
      'Grab the handle with straight arms, knees bent, shins upright.',
      'Push with your legs first, then lean back slightly, then pull the handle to your lower ribs.',
      'Return in reverse: arms out, lean forward, then bend your knees.',
      'Row at an easy pace for a few minutes, then settle into your working pace.',
    ],
    tips: ['Legs, body, arms on the way out. Arms, body, legs on the way back.', 'Most of the power comes from your legs.', 'Damper around 3 to 5 is plenty.'],
    safety: ['Keep your back straight; don’t hunch.', 'Stop if your lower back hurts.'],
  },
  stairs: {
    gear: 'Stair climber',
    steps: [
      'Hold the rails and step on, then press Start at the slowest speed.',
      'Step with your whole foot on each stair.',
      'Raise the speed slowly until you reach your working effort.',
      'Stand tall and use the rails only lightly for balance.',
      'Slow it down for the last 2 minutes, then stop the machine before stepping off.',
    ],
    tips: ['Don’t lean on the rails; it takes the work away.', 'Short, steady steps.'],
    safety: ['Hold on if you feel unsteady.', 'Stop if you feel dizzy or have chest pain.'],
  },
  outdoor: {
    gear: 'Comfortable shoes',
    steps: [
      'Pick a safe route with good footing and light.',
      'Start with 5 minutes of easy walking to warm up.',
      'Pick up to your working pace for the time in your plan.',
      'Walk or run tall, with relaxed shoulders and arms swinging.',
      'Finish with 3 to 5 minutes of easy walking.',
    ],
    tips: ['You should be able to talk in short sentences.', 'Short, quick steps are easier on your joints than long strides.'],
    safety: ['Carry water and your phone.', 'Wear something bright near traffic.', 'Stop if you feel dizzy or have chest pain.'],
  },
  other: {
    gear: 'Your cardio of choice',
    steps: [
      'Start easy for 3 to 5 minutes to warm up.',
      'Build up to a steady effort where you can still talk in short sentences.',
      'Keep that pace for the time in your plan.',
      'Ease off for the last few minutes to cool down.',
    ],
    tips: ['Steady beats fast for building fitness.'],
    safety: ['Stop if you feel dizzy, faint or have chest pain.'],
  },
};

/** The how-to guide for a cardio machine, titled with the plan's name for it when given. */
export function cardioGuideFor(machine: CardioMachine | string, name?: string | null, cue?: string | null): ExerciseGuide {
  const g = CARDIO[(machine in CARDIO ? machine : 'other') as CardioMachine];
  return { ...g, title: name?.trim() || g.gear, tips: withCue(g.tips, cue?.trim()) };
}
