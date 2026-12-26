// Ask Val: plain answers to the questions beginners actually ask.
//
// Everything here works on the phone with no connection. The answers are
// written in advance, and the ones about "me" are filled in from the
// person's own plan and log. Nothing is sent anywhere.
import { lookBack } from './look-back';
import { DAY_NAMES } from './plan';
import { awayLabel, roughMinutes, todayView } from './today';
import type { WeeklyPlan, WorkoutSession } from './types';

export type ValAnswer = {
  /** The question as Val heard it. */
  question: string;
  /** Short paragraphs, in order. */
  body: string[];
  /** Somewhere in the app that helps with this. */
  link?: { label: string; href: '/' | '/plan' | '/progress' | '/you' | '/about-you' };
};

export type AskContext = {
  plan: WeeklyPlan | null;
  sessions: WorkoutSession[];
  now: Date;
};

type Topic = {
  id: string;
  question: string;
  /** Any of these, as whole words or phrases, makes this the topic. Earlier topics win ties. */
  words: string[];
  answer(ctx: AskContext): Omit<ValAnswer, 'question'>;
};

const TOPICS: Topic[] = [
  {
    id: 'today',
    question: 'What should I do today?',
    words: ['today', 'what should i do', 'what now', 'next workout', 'whats next', 'what is next'],
    answer: ({ plan, sessions, now }) => {
      if (!plan) return { body: ['You do not have a plan yet. Set one up and Val will lay out your week.'], link: { label: 'Open Today', href: '/' } };
      const view = todayView(plan, sessions, now);
      const day = view.day;
      if (!day) return { body: ['Your plan has no workouts in it yet. Open your plan to add some.'], link: { label: 'Open my plan', href: '/plan' } };
      const about = day.exercises.length ? `about ${roughMinutes(day)} minutes` : 'a cardio day';
      const body =
        view.kind === 'first'
          ? [`Your first workout: ${day.title}, ${about}. The weights are light on purpose, so the only job today is learning the moves.`]
          : view.kind === 'back'
            ? [
                `It has been about ${awayLabel(view.daysAway ?? 14)}, so ease back in with ${day.title}, ${about}.`,
                'Val starts your weights a little lighter after a break. That is normal, and it comes back quickly.',
              ]
            : view.kind === 'missed'
              ? [
                  `${DAY_NAMES[day.dayOfWeek]}’s workout (${day.title}) is still open. You can do it today, or let it go and pick up with the next one.`,
                  'Either is fine. One missed workout changes nothing.',
                ]
              : view.kind === 'rest'
                ? [`Today is a rest day. Rest is when your body builds on the work. Next up is ${day.title} on ${DAY_NAMES[day.dayOfWeek]}.`, 'A walk or some easy stretching is plenty.']
                : view.kind === 'done'
                  ? ['Today’s workout is already done. Nice work. Rest, eat well and sleep.']
                  : [`Today is ${day.title}, ${about}. If you are short on time, Today has a short version that still counts.`];
      return { body, link: { label: 'Open Today', href: '/' } };
    },
  },
  {
    id: 'doing',
    question: 'How am I doing?',
    words: ['how am i doing', 'am i improving', 'progress', 'getting stronger', 'is it working', 'results'],
    answer: ({ plan, sessions, now }) => {
      const done = sessions.filter((s) => s.finishedAt).length;
      if (!done) return { body: ['You have not logged a workout yet, so there is nothing to judge. Do the first one and Val starts keeping track.'], link: { label: 'Open Today', href: '/' } };
      const back = plan ? lookBack(plan, sessions, now) : null;
      const body = [`You have logged ${done} workout${done === 1 ? '' : 's'} so far.`];
      if (back) body.push(back.headline, ...back.wins);
      body.push('In the first months, showing up is the result. Small steps up in weight or reps, most weeks, is exactly what good progress looks like.');
      return { body, link: { label: 'See my progress', href: '/progress' } };
    },
  },
  {
    id: 'weight',
    question: 'How much weight should I use?',
    words: ['how much weight', 'what weight', 'how heavy', 'too heavy', 'too light', 'which weight', 'starting weight'],
    answer: () => ({
      body: [
        'Use the weight Val shows for each set. It comes from what you did last time and how hard you said it felt.',
        'A good weight lets you finish every rep with steady form and feel like you had two or three more in you.',
        'If you could have done many more, tap Easy after the last set and Val adds weight sooner. If you barely made it, tap Hard and Val holds or takes a little off.',
      ],
    }),
  },
  {
    id: 'sore',
    question: 'I’m sore. Should I still work out?',
    words: ['sore', 'soreness', 'aching', 'ache', 'stiff', 'doms'],
    answer: () => ({
      body: [
        'Sore muscles a day or two after a workout are normal, most of all in the first few weeks. It fades as your body gets used to the work.',
        'You can train while a bit sore. Warm up gently, and it usually eases once you are moving. If it is bad, take the short version or an extra rest day.',
        'Sharp pain, pain in a joint, or pain that gets worse as you go is different. Stop that exercise and see a doctor or physiotherapist if it does not settle.',
      ],
    }),
  },
  {
    id: 'pain',
    question: 'Something hurts when I do an exercise',
    words: ['hurt', 'hurts', 'pain', 'painful', 'injury', 'injured', 'pinch', 'twinge'],
    answer: () => ({
      body: [
        'Stop that exercise for today. Effort and a burning feeling in the muscle are fine. Sharp, pinching or joint pain is not something to push through.',
        'During a workout you can tap Swap this move to bring in a similar exercise that may feel better.',
        'If it keeps hurting, or hurts when you are resting, see a doctor or physiotherapist. Val is a coach, not a medical professional.',
      ],
    }),
  },
  {
    id: 'missed',
    question: 'I missed a workout. What now?',
    words: ['missed', 'skipped', 'skip', 'fell off', 'behind', 'catch up', 'make up'],
    answer: () => ({
      body: [
        'Nothing to make up. Do the next workout on your plan as if nothing happened.',
        'If a missed workout is still showing on Today, you can do it today or let it go. Doing two in one day to catch up is not worth it.',
        'After two weeks or more away, Val starts your weights a little lighter and builds you back up.',
      ],
      link: { label: 'Open Today', href: '/' },
    }),
  },
  {
    id: 'time',
    question: 'I only have 15 or 20 minutes',
    words: ['short on time', 'no time', 'busy', 'quick workout', 'only have', '15 minutes', '20 minutes', 'short version'],
    answer: () => ({
      body: [
        'Use the short version on Today. It is the first three moves of the day, two sets each, and it counts as the day’s workout.',
        'A short workout done beats a full one skipped. Staying in the habit matters more than any single session.',
      ],
      link: { label: 'Open Today', href: '/' },
    }),
  },
  {
    id: 'rest',
    question: 'How long should I rest between sets?',
    words: ['rest between', 'how long rest', 'rest timer', 'between sets', 'how long should i rest'],
    answer: () => ({
      body: [
        'About a minute and a half is right for most sets, which is what the rest timer counts down.',
        'It is a guide, not a rule. If you are still breathing hard, tap +30 s. If you feel ready sooner, go.',
      ],
    }),
  },
  {
    id: 'restday',
    question: 'What should I do on a rest day?',
    words: ['rest day', 'day off', 'days off', 'off day', 'recover', 'recovery'],
    answer: () => ({
      body: [
        'Rest days are part of the plan. Muscles get stronger between workouts, not during them.',
        'A walk, some easy stretching and a good night’s sleep are all you need. You do not have to earn your rest.',
      ],
    }),
  },
  {
    id: 'form',
    question: 'How do I know my form is right?',
    words: ['form', 'technique', 'doing it right', 'doing it wrong', 'how do i do', 'how to do', 'correctly'],
    answer: () => ({
      body: [
        'Tap How to under any exercise for step-by-step instructions and the mistakes to watch for.',
        'Start light enough that every rep looks the same. If the last reps turn into a different movement, the weight is too heavy for now.',
        'Filming one set from the side on your phone is the quickest way to see what you are really doing.',
      ],
    }),
  },
  {
    id: 'machine',
    question: 'The machine I need is taken',
    words: ['taken', 'machine is busy', 'in use', 'occupied', 'dont have', 'do not have', 'no machine', 'swap', 'different exercise', 'alternative'],
    answer: () => ({
      body: [
        'In the workout, tap Swap this move. Val brings in a similar exercise that works the same muscles and keeps it on your plan.',
        'You can also do your exercises in a different order and come back to the busy one.',
        'If your gym never has a piece of equipment, scan what it does have from the You tab and Val plans around it.',
      ],
      link: { label: 'Open the You tab', href: '/you' },
    }),
  },
  {
    id: 'often',
    question: 'How often should I work out?',
    words: ['how often', 'how many days', 'times a week', 'every day', 'everyday', 'too much', 'enough'],
    answer: ({ plan }) => {
      const n = plan?.days.filter((d) => d.exercises.length).length ?? 0;
      return {
        body: [
          n ? `Your plan has ${n} lifting day${n === 1 ? '' : 's'} a week, which is enough to get stronger.` : 'Two or three days a week is enough to get stronger when you are starting out.',
          'More is not better at the start. What works is the number of days you can keep doing for months.',
          'You can change your days on the Plan tab at any time.',
        ],
        link: { label: 'Open my plan', href: '/plan' },
      };
    },
  },
  {
    id: 'food',
    question: 'What should I eat?',
    words: ['eat', 'food', 'diet', 'protein', 'calories', 'nutrition', 'lose weight', 'lose fat', 'weight loss'],
    answer: () => ({
      body: [
        'Keep it simple: regular meals, some protein at each one (meat, fish, eggs, dairy, beans or tofu), plenty of vegetables, and enough water.',
        'To lose fat, eating a little less than you burn is what moves the scale. Lifting keeps your muscle while you do it.',
        'Val does not give medical or diet prescriptions. For a health condition or a specific eating plan, talk to a doctor or a registered dietitian.',
      ],
    }),
  },
  {
    id: 'nervous',
    question: 'I feel out of place at the gym',
    words: ['nervous', 'embarrassed', 'scared', 'anxious', 'intimidated', 'out of place', 'judged', 'everyone is watching', 'awkward'],
    answer: () => ({
      body: [
        'Almost everyone feels that at the start, and almost nobody is watching. People in a gym are busy with their own workout.',
        'Having a plan helps most. You know which exercises you are doing and how many, so you are never standing around wondering.',
        'Quieter times are usually mid-morning, mid-afternoon and later in the evening. And asking staff how a machine adjusts is completely normal.',
      ],
    }),
  },
  {
    id: 'warmup',
    question: 'Do I need to warm up?',
    words: ['warm up', 'warmup', 'warm-up', 'stretch', 'stretching', 'cool down'],
    answer: () => ({
      body: [
        'A few minutes is enough: five minutes of easy walking or cycling, then one light set of your first exercise before the sets that count.',
        'Long stretching before lifting is not needed. Save it for after, or for rest days, if you enjoy it.',
      ],
    }),
  },
  {
    id: 'when',
    question: 'When will I see results?',
    words: ['how long until', 'when will i', 'see results', 'how long does it take', 'how soon', 'how long before'],
    answer: () => ({
      body: [
        'You will feel stronger within two or three weeks, as your body learns the moves. The weights in your log go up before anything shows in the mirror.',
        'Visible change usually takes two to three months of steady training. The Progress tab shows the steps along the way.',
      ],
      link: { label: 'See my progress', href: '/progress' },
    }),
  },
];

/** Questions offered as buttons, in this order. */
export const SUGGESTED: string[] = ['today', 'weight', 'sore', 'missed', 'time', 'machine', 'form', 'doing', 'nervous'].map(
  (id) => TOPICS.find((t) => t.id === id)!.question,
);

const plain = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/**
 * Val's answer to a question, or null when Val has nothing written for it.
 * Matching is on whole words and phrases, and the topic with the most
 * matches wins, so "my shoulder hurts on the press" lands on pain.
 */
export function askVal(question: string, ctx: AskContext): ValAnswer | null {
  const q = plain(question);
  if (!q.trim()) return null;
  const exact = TOPICS.find((t) => plain(t.question) === q);
  let best: Topic | null = exact ?? null;
  if (!best) {
    let top = 0;
    for (const t of TOPICS) {
      const hits = t.words.filter((w) => q.includes(plain(w))).length;
      if (hits > top) {
        top = hits;
        best = t;
      }
    }
  }
  if (!best) return null;
  return { question: best.question, ...best.answer(ctx) };
}

/** What Val says when there is no answer written for the question. */
export const NO_ANSWER =
  'Val does not have an answer for that one yet. Try one of the questions below, or ask it a different way. For anything about pain or your health, a doctor is the right person to ask.';
