// Ask Val: what is sent with a question, what is accepted back, and the words
// that never wait for a server. Pure functions only.
import type { CoachProfile } from './coach';
import type { Experience, Limitation } from './types';
import { callErrorCode, sendableName } from './val-request';

export const MAX_QUESTION = 300;
const MAX_ANSWER = 1200;

/** Everything that goes with a question. Not the name, the age or any health reading. */
export type AskRequest = {
  question: string;
  exercise?: string;
  experience?: Experience;
  soreSpots?: Limitation[];
};

const EXPERIENCES: Experience[] = ['new', 'tried', 'returning'];
const SORE: Limitation[] = ['knees', 'back', 'shoulders'];

/** The request, built field by field so nothing else from the profile can ride along. Null when there is no question in it. */
export function askRequest(question: string, exercise: string | null | undefined, coach: CoachProfile | null | undefined): AskRequest | null {
  const text = question.replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION).trim();
  if (!text) return null;
  const name = sendableName(exercise);
  const experience = EXPERIENCES.find((e) => e === coach?.experience);
  const soreSpots = SORE.filter((s) => coach?.limitations?.includes(s));
  return { question: text, ...(name ? { exercise: name } : {}), ...(experience ? { experience } : {}), ...(soreSpots.length ? { soreSpots } : {}) };
}

export type AskAnswer = { answer: string; seeDoctor: boolean };

/** Val's reply, or null when it isn't one. An answer that doesn't say whether to see a doctor is not trusted. */
export function readAnswer(raw: unknown): AskAnswer | null {
  const x = (raw ?? {}) as { answer?: unknown; seeDoctor?: unknown };
  if (typeof x.answer !== 'string' || typeof x.seeDoctor !== 'boolean') return null;
  const answer = x.answer.replace(/\s*—\s*/g, ', ').trim();
  return answer && answer.length <= MAX_ANSWER ? { answer, seeDoctor: x.seeDoctor } : null;
}

export const NO_ANSWER = 'Val can’t answer right now. The common questions above work any time, even offline.';

/** What to say when no answer came. Only the daily limit has words of its own from the server. */
export function failureLine(e: unknown): string {
  const message = e instanceof Error ? e.message : '';
  return callErrorCode(e) === 'resource-exhausted' && /[a-z]/i.test(message) ? message : NO_ANSWER;
}

/** Sends a question. Always comes back with an answer or with words to show in its place. Never throws. */
export async function sendQuestion(call: (request: AskRequest) => Promise<unknown>, request: AskRequest): Promise<{ answer: AskAnswer } | { failed: string }> {
  try {
    const answer = readAnswer(await call(request));
    return answer ? { answer } : { failed: NO_ANSWER };
  } catch (e) {
    return { failed: failureLine(e) };
  }
}

// ---------- Before anything is sent ----------

export type Warning = {
  kind: 'emergency' | 'crisis' | 'stop';
  title: string;
  lines: string[];
};

const EMERGENCY: Warning = {
  kind: 'emergency',
  title: 'Stop and get help now',
  lines: [
    'Stop exercising and sit down.',
    'Chest pain, fainting, trouble breathing, or sudden weakness on one side needs medical help right away. Call your local emergency number (911 in the US).',
    'If someone is with you, tell them now.',
  ],
};
const CRISIS: Warning = {
  kind: 'crisis',
  title: 'You matter more than any workout',
  lines: [
    'I’m really glad you said that. Please talk to someone now: a person you trust, or a doctor.',
    'In the US you can call or text 988 at any time, day or night. Anywhere else, your local emergency number can help you reach someone.',
    'If you might be in danger right now, call your emergency number.',
  ],
};
const STOP: Warning = {
  kind: 'stop',
  title: 'Stop and get this checked',
  lines: [
    'Feeling worked is normal. Sharp pain, dizziness or chest pain means stop.',
    'Leave this exercise alone for now, and see a doctor or a physical therapist before you train on it again.',
    'If it is severe or getting worse, get medical help today.',
  ],
};

const CRISIS_WORDS = [
  /\b(kill|killing) (myself|my self)\b/,
  /\b(hurt|hurting|harm|harming|cut|cutting) myself on purpose\b/,
  // A thumbless grip and a running drill go by this word too.
  /\bsuicid(?!es\b|e (?:grip|sprint|drill))/,
  /\bself[ -]?harm/,
  /\b(end|take|ending|taking) my (own )?life\b/,
  /\bend it all\b/,
  /\bbetter off (dead|without me)\b/,
  /\b(been|keep|started) cutting myself\b(?! some slack)/,
  /\b(want|wanna|wish|ready) (to )?(die|be dead|i was dead|i were dead)\b/,
  /\b(don['’]?t|do not|no longer) (want to|wanna) (live|be alive|be here anymore)\b/,
  /\bno reason to live\b/,
];
/** "I want to hurt myself", but not "I don’t want to hurt myself" or "how do I not hurt myself", which is what a careful beginner asks. */
const HURT_SELF = /(.{0,25})\b(want to|wanna|urge to|feel like|thinking (?:about|of)) (?:hurt|harm|cut)(?:ting|ing)? myself\b(?! some slack)/;
/** Right before it, with a word or two between at most: "I don’t know why, but I want to" is no such no. */
const NOT_THAT = /\b(don['’]?t|do not|didn['’]?t|not|never|without)(?: \w+){0,2} $/;

const EMERGENCY_WORDS = [
  // Not the exercises named after it, and not "chest up", which is a cue.
  /\bchest\b(?![ -]?(?:press|fly|flye|flies|day|workout|exercise|supported|muscle))(?! (?:up|out|high|tall)\b).{0,20}\b(pains?|painful|tight|tightness|pressure|hurts?|hurting|crushing)\b/,
  /\b(pains?|tightness|pressure)\b.{0,20}\bchest\b(?![ -]?(?:press|fly|flye|flies|day|workout|exercise|supported))/,
  /\btight chest\b(?! (?:stretch|muscle))/,
  /\bheart\b.{0,12}\b(hurts?|hurting|pains?)\b/,
  /\bheart attack\b/,
  /\bfaint(ed|ing|s)?\b/,
  /\bpass(ed|ing)? out\b/,
  // People black out days on their plan, and knees collapse in on a squat. Neither is an emergency.
  /(\b(i|and|then|just|nearly|almost|about to|going to|gonna|might) black(ed)?|\bblacking) out\b(?! (?:(?:a|my|the|some|every|this|next) )?(?:mon|tues|wednes|thurs|fri|satur|sun|day|weekend))/,
  /\b(i|just|nearly|almost|suddenly) collapsed\b/,
  /\bi['’]?(m| am|ll| will| might) (about to |going to |gonna )?collapse\b/,
  /\b(can['’]?t|cannot|can not|couldn['’]?t|unable to|trouble|hard to|struggling to) (breathe?|breathing|catch my breath|get (any )?air)\b/,
  /\b(slurred|slurring)\b/,
  /\b(face|arm|leg|side)\b.{0,15}\b(went|gone|is|feels?) (suddenly )?(numb|weak|drooping)\b.{0,20}\b(suddenly|one side)\b/,
  /\bsudden(ly)?\b.{0,20}\b(numb|numbness|weakness)\b/,
];
const STOP_WORDS = [
  /\b(sharp|stabbing|shooting|severe|tearing) pains?\b/,
  /\bpain\b.{0,12}\b(sharp|stabbing|shooting|severe)\b/,
  /\b(dizzy|dizziness|light[ -]?headed|vertigo)\b/,
  /\b(numb|numbness|pins and needles)\b/,
  /\b(heard|felt|feel) (a|something) (pop|snap|tear)\b/,
  /\bpalpitations?\b/,
  /\b(swollen|swelling)\b/,
  /\b(dark|brown|cola)[ -]?(colou?red )?(pee|urine)\b/,
];

/**
 * Words in a question that should not wait for a server. The card shows at
 * once and nothing is sent. It is quick to warn on purpose: someone who meant
 * something else can still send the question.
 */
export function warningIn(question: string): Warning | null {
  const text = question.toLowerCase().replace(/\s+/g, ' ');
  const self = HURT_SELF.exec(text);
  if (CRISIS_WORDS.some((w) => w.test(text)) || (self && !NOT_THAT.test(self[1]))) return CRISIS;
  if (EMERGENCY_WORDS.some((w) => w.test(text))) return EMERGENCY;
  return STOP_WORDS.some((w) => w.test(text)) ? STOP : null;
}

/**
 * The title over an answer from Val that says to see someone. The answer may be
 * about an injury, a pregnancy, food or a very low day, so it has to be kind to
 * all of them. What to stop, or whom to call, is in the answer.
 */
export const SEE_DOCTOR_TITLE = 'Please talk to someone about this';
