// The questions nearly every new lifter has, with written answers. They work
// offline and without an account, so nobody has to wait for Val, or ask, to
// hear that shaky arms are normal. General words only: no diet numbers, no
// promises, and anything worrying ends with stopping and getting it checked.
import { STOP_LINE } from './first-day';

export type CommonQuestion = { id: string; question: string; answer: string[] };

export const COMMON_QUESTIONS: CommonQuestion[] = [
  {
    id: 'shaky',
    question: 'My arms and legs shake. Is that normal?',
    answer: [
      'Yes. Shaking is common when a move is new or the last few reps are hard. It usually fades as your body learns the move.',
      'If you can’t keep the weight steady, put it down, rest, and go a little lighter on the next set.',
    ],
  },
  {
    id: 'sore',
    question: 'I’m sore. Can I train again?',
    answer: [
      'Mild soreness for a day or two after a workout is normal, most of all in the first weeks. An easy walk often helps it feel better.',
      'If a muscle is only a bit stiff, you can train. Start light and see how it feels once you’re warm. If it still hurts to move normally, give it another day.',
      'Soreness that is severe, that keeps getting worse, or that comes with swelling or dark urine is not ordinary. Stop and get medical help.',
    ],
  },
  {
    id: 'weight',
    question: 'How heavy should I go?',
    answer: [
      'Pick a weight where you finish the set with good form and feel you could do 2 or 3 more reps.',
      'Could have done lots more? Go up a little next time. Form falling apart? Go lighter. Tell Val how each move felt and the next weight is worked out from that.',
      'Starting too light costs you nothing. It gives you time to learn the move.',
    ],
  },
  {
    id: 'rest',
    question: 'How long do I rest between sets?',
    answer: [
      'Long enough that you feel ready to do the next set well. For most moves that’s 1 to 2 minutes, and a bit longer after big leg moves is fine.',
      'The rest timer starts when you tick a set. It’s a guide, so take more time if you need it.',
    ],
  },
  {
    id: 'form',
    question: 'What if I’m doing it wrong?',
    answer: [
      'Your form doesn’t have to be perfect to be good enough. Move slowly, stay in control, and use a light weight while you learn.',
      'Tap How to on any exercise for the steps. Filming one set from the side is a good way to check yourself.',
      'In a gym, you can ask a member of staff to watch a set. They get asked all the time.',
    ],
  },
  {
    id: 'taken',
    question: 'The machine I need is taken. What now?',
    answer: [
      'You can ask how many sets they have left, or whether you can take turns. Both are normal things to ask.',
      'Or tap “Machine taken? Swap it” in your workout for a move that does a similar job, or “Do it later” to come back to it.',
    ],
  },
  {
    id: 'missed',
    question: 'I missed a week. Do I start over?',
    answer: [
      'No. Do the next workout on your plan and carry on from there. There’s nothing to make up.',
      'The first one back may feel harder than you remember. Go a little lighter if it does. It comes back.',
    ],
  },
  {
    id: 'breathing',
    question: 'How do I breathe when I lift?',
    answer: [
      'Breathe out on the hard part, when you push, pull or stand up. Breathe in on the way back.',
      'Lost track? Just keep breathing. The main thing is not to hold your breath through the whole set.',
    ],
  },
  {
    id: 'warm-up',
    question: 'Do I really need to warm up?',
    answer: [
      'Yes, but it’s short. Five easy minutes of walking or biking, then one light set of your first exercise.',
      'It gets you warm and lets you practice the move before the weight goes up. Long stretches can wait until after, if you like them.',
    ],
  },
  {
    id: 'food',
    question: 'Should I eat before? And why do I sweat so much?',
    answer: [
      'Do what feels comfortable. Many people like a light snack an hour or two before, and leave a big meal for after. If training on an empty stomach makes you feel weak or shaky, eat something first.',
      'Some people sweat a lot and some hardly at all. It’s how your body cools down, not a score. Keep water nearby and sip when you’re thirsty.',
      'If you have a health condition or take medicine that affects when you should eat, ask your doctor.',
    ],
  },
  {
    id: 'stop',
    question: 'When should I stop?',
    answer: [
      STOP_LINE,
      'For chest pain, fainting or trouble breathing, call your local emergency number (911 in the US).',
      'For a sharp pain, or one that keeps coming back, leave that move alone and see a doctor or a physical therapist before you do it again.',
      'And you can always stop because today is not the day. What you did still counts.',
    ],
  },
  {
    id: 'results',
    question: 'How soon will I see results?',
    answer: [
      'Most people feel it before they see it. In the first weeks moves get smoother and weights feel lighter, because your body is learning.',
      'Changes you can see take longer, usually months, and they are different for everyone. Turning up most weeks matters more than any single workout.',
      'The Progress tab shows how far each move has come, even on days it doesn’t feel like it.',
    ],
  },
];
