// Reading a workout plan that was typed or pasted: which day each workout is
// on, and the sets, reps, weight, time or distance of each thing in it. It all
// happens on the phone, with no AI call. Anything it can't make out is handed
// back, so the person sees what was left out, and a number that wasn't written
// stays empty for them to fill in. Nothing is guessed.
import { hasWrittenGuide } from './exercise-guides';
import type { CardioMachine } from './types';

export type TextWeights = {
  kind: 'weights';
  name: string;
  sets: number | null;
  /** Seconds when `timed`. */
  reps: number | null;
  timed: boolean;
  /** In pounds. Null when none was written. */
  weightLb: number | null;
  /** What else the line said: "8 to 12 reps. Each side." */
  note: string;
};
export type TextCardio = {
  kind: 'cardio';
  machine: CardioMachine;
  name: string;
  minutes: number | null;
  /** Miles, or meters on a rower. */
  distance: number | null;
  note: string;
};
export type TextMove = TextWeights | TextCardio;
export type TextDay = {
  /** 0 = Monday. Empty when the plan doesn't say. Several when one workout is done on more than one day. */
  on: number[];
  title: string;
  moves: TextMove[];
};
export type TextPlan = {
  days: TextDay[];
  /** Lines that couldn't be read, as they were written. */
  left: string[];
  /** The text went on to another week. Valere plans one week that repeats, so only the first was read. */
  moreWeeks: boolean;
};

export const MAX_PLAN_TEXT = 8000;
const MAX_NAME = 60;
const MAX_NOTE = 160;

// ---------- Days ----------

const DAY = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?';
const DAY_LIST = new RegExp(`^(${DAY}(?:\\s*(?:/|,|&|\\+|-(?=\\s*(?:mon|tue|wed|thu|fri|sat|sun))|\\band\\b)\\s*${DAY})*)(?![a-z])`, 'i');
const ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
/** "M/W/F", "T/Th", "MWF". */
const SHORT_LIST = /^((?:(?:th|tu|sa|su|m|t|w|f)(?:\s*[/,&]\s*(?:th|tu|sa|su|m|t|w|f))+)|mwf|tth)(?=\s*(?:$|[:\-(]))/i;
const SHORT: Record<string, number> = { m: 0, t: 1, tu: 1, w: 2, th: 3, f: 4, sa: 5, su: 6 };
const COUNT_WORDS = 'one|two|three|four|five|six|seven';
/** "Day 1", "Workout B", "Session 3". */
const NUMBERED = new RegExp(`^(?:day|workout|session)\\s*#?\\s*(?:[1-7]|[a-g]|${COUNT_WORDS})(?![a-z0-9])`, 'i');
const WEEK = /^weeks?\s*#?\s*(\d+)/i;
const REST = /^(?:rest|off|recover(?:y)?|day off|no (?:workout|training))\b(?!.*\d)/i;

/** Words a workout's name is made of. A line of nothing else is a heading, not an exercise. */
const TITLE_WORDS = new Set(
  'push pull leg legs upper lower full total body chest back arm arms shoulder shoulders core abs cardio glute glutes hamstring hamstrings quad quads bicep biceps tricep triceps day days workout session strength power hypertrophy conditioning hiit a b c d and'.split(' '),
);
const SECTION = /^(?:warm[\s-]*ups?|cool[\s-]*downs?|main(?: lifts?| work)?|accessor(?:y|ies)(?: work)?|finishers?|supersets?|circuits?|exercises?|strength|cardio)\s*:?$/i;

const wordsOf = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
const isTitle = (s: string) => {
  const words = wordsOf(s);
  return words.length > 0 && words.length <= 8 && !/\d/.test(s) && words.every((w) => TITLE_WORDS.has(w));
};

/** "PUSH (Monday)" and "Upper body - Tuesday": the name first, then the day. */
const DAY_LAST = new RegExp(`^([^\\d:,]{2,40}?)\\s*[-(:]\\s*(${DAY}(?:\\s*(?:/|,|&|\\+|\\band\\b)\\s*${DAY})*)\\s*\\)?\\s*:?$`, 'i');

/** The days a line starts with, and what follows them, or null when it doesn't start with any. */
function dayHead(line: string): { on: number[]; rest: string; numbered: boolean } | null {
  const named = DAY_LIST.exec(line);
  if (named) {
    const on = [...new Set((named[1].toLowerCase().match(/mon|tue|wed|thu|fri|sat|sun/g) ?? []).map((d) => ORDER.indexOf(d)))];
    return { on, rest: line.slice(named[0].length), numbered: false };
  }
  const short = SHORT_LIST.exec(line);
  if (short) {
    const text = short[1].toLowerCase();
    const parts = text === 'mwf' ? ['m', 'w', 'f'] : text === 'tth' ? ['t', 'th'] : text.split(/\s*[/,&]\s*/);
    return { on: [...new Set(parts.map((p) => SHORT[p]))], rest: line.slice(short[0].length), numbered: false };
  }
  const last = DAY_LAST.exec(line);
  if (last) return { on: [...new Set((last[2].toLowerCase().match(/mon|tue|wed|thu|fri|sat|sun/g) ?? []).map((d) => ORDER.indexOf(d)))], rest: last[1], numbered: false };
  const numbered = NUMBERED.exec(line);
  if (!numbered) return null;
  // "Day 1 (Monday)" and "Day 1 - Mon: Legs" say both.
  const rest = line.slice(numbered[0].length);
  const inner = dayHead(rest.replace(/^[\s:.\-(,]+/, '').replace(/^([a-z]+)\)/i, '$1'));
  return inner && !inner.numbered ? { ...inner, numbered: true } : { on: [], rest, numbered: true };
}

// ---------- One exercise ----------

const LB_PER_KG = 2.20462;
const MI_PER_KM = 0.621371;
const num = (s: string) => Number(s.replace(',', '.'));
const round = (n: number, to: number) => Math.round(n / to) * to;

/** Things that are sets and reps when they are written that way, but time or distance otherwise. */
const CARDIO_WORDS =
  /\b(?:treadmill|incline walk|elliptical|cross[\s-]?trainer|stair\s?(?:master|climber|s)?|stairs|bike|biking|cycl(?:e|ing)|spin(?:ning)?|peloton|row(?:er|ing)?|erg|run(?:s|ning)?|jog(?:s|ging)?|walk(?:s|ing)?|hik(?:e|ing)|sprints?|tempo|swim(?:ming)?|laps|cardio|hiit|jump(?:ing)? rope|skipping|basketball|soccer|tennis|dance|dancing|zumba|warm[\s-]?up|cool[\s-]?down|ruck(?:ing)?)\b/i;

function machineFor(text: string): CardioMachine {
  const kinds = [/treadmill|incline walk/i, /elliptical|cross[\s-]?trainer/i, /stair/i, /bike|biking|cycl|spin|peloton/i, /\b(?:row(?:er|ing)?|erg)\b/i, /\b(?:run(?:s|ning)?|jog\w*|swim\w*)\b/i];
  // "Cycling, jogging or elliptical": any of them will do. "Treadmill run" is one thing.
  if (kinds.filter((k) => k.test(text)).length > 1 && /\bor\b|,|\//i.test(text)) return 'other';
  if (/treadmill|incline walk/i.test(text)) return 'treadmill';
  if (/elliptical|cross[\s-]?trainer/i.test(text)) return 'elliptical';
  if (/stair/i.test(text)) return 'stairs';
  if (/bike|biking|cycl|spin|peloton/i.test(text)) return 'bike';
  if (/\b(?:row(?:er|ing)?|erg)\b/i.test(text)) return 'rower';
  if (/\b(?:run|runs|running|jog\w*|walk\w*|hik\w+|sprints?|tempo|ruck\w*|repeats|intervals)\b/i.test(text)) return 'outdoor';
  return 'other';
}

const TIME = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|to)\s*(\d+(?:[.,]\d+)?))?\s*(hours?|hrs?|h|minutes?|mins?|'|m(?=\s*(?:$|[^a-z])))(?![a-z])/i;
const DISTANCE = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|to)\s*(\d+(?:[.,]\d+)?))?[\s-]*(miles?|mi|kilomet(?:er|re)s?|kms?|k|met(?:er|re)s?|m)(?![a-z])/i;
/** Things that go on for a while without being cardio on a machine: "Yoga 30 min". */
const LONG_ENOUGH_MIN = 5;
const JUST_LIFTING = /\b(?:strength|weights?|lift(?:s|ing)?|work\s?out|training|session|gym|circuit)\b/i;
const INTERVALS = /(\d{1,2})\s*x\s*(\d{2,4})\s*(?:met(?:er|re)s?|m)(?![a-z])/i;
const NAME_EDGES = /^[\s:;,.\-–(@x/]+(?=\S)|[\s:;,.\-–(@/]+$/gi;

/** What is left of a line once its numbers are out, as a name. */
function nameFrom(text: string): string {
  let name = text.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ');
  for (let i = 0; i < 2; i++) name = name.replace(NAME_EDGES, '').replace(/^(?:of|for)\s+/i, '').replace(/\b(?:for|of|with|at|on|the|w\/)$/i, '').trim();
  // An opening bracket whose end went with the numbers, or the other way round.
  if ((name.match(/\(/g) ?? []).length !== (name.match(/\)/g) ?? []).length) name = name.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  name = name.slice(0, MAX_NAME).trim();
  return name ? (name[0].toUpperCase() + name.slice(1)).replace(/^(?:ohp|rdl|db|bb|kb)\b/i, (w) => w.toUpperCase()) : '';
}

function readCardio(text: string): TextCardio | null {
  if (!CARDIO_WORDS.test(text) && !(INTERVALS.test(text) && /repeats|intervals/i.test(text))) {
    // "Yoga 30 min" goes on the week by its name and time. "Strength training 30 min" doesn't say what to do.
    const t = TIME.exec(text);
    if (!t || JUST_LIFTING.test(text) || text.length > 60 || (!/^h/i.test(t[3]) && num(t[1]) < LONG_ENOUGH_MIN)) return null;
  }
  const notes: string[] = [];
  let rest = text;
  let minutes: number | null = null;
  let distance: number | null = null;
  const machine = machineFor(text);
  const far = (value: number, unit: string): number => {
    const u = unit.toLowerCase();
    const metres = u.startsWith('mi') ? value / MI_PER_KM * 1000 : u.startsWith('k') ? value * 1000 : value;
    return machine === 'rower' ? Math.round(metres) : round((metres / 1000) * MI_PER_KM, 0.05);
  };
  const repeats = INTERVALS.exec(rest);
  if (repeats && machine !== 'other') {
    distance = far(num(repeats[1]) * num(repeats[2]), 'm');
    notes.push(`${repeats[1]} × ${repeats[2]} m.`);
    rest = rest.replace(repeats[0], ' ');
  } else {
    // "400 m" is a distance and "40 m" is minutes: nobody writes a 40 meter cardio session.
    const d = DISTANCE.exec(rest);
    if (d && !(d[3].toLowerCase() === 'm' && num(d[1]) < 100)) {
      distance = far(num(d[1]), d[3]);
      if (d[2]) notes.push(`${d[1]} to ${d[2]} ${d[3]}.`);
      rest = rest.replace(d[0], ' ');
    }
  }
  const t = TIME.exec(rest);
  if (t) {
    const each = /^h/i.test(t[3]) ? 60 : 1;
    minutes = Math.round(num(t[1]) * each);
    if (t[2]) notes.push(`${t[1]} to ${t[2]} ${each === 60 ? 'hours' : 'minutes'}.`);
    rest = rest.replace(t[0], ' ');
  }
  if (minutes === null && distance === null) return null;
  const name = nameFrom(rest.replace(/\bmiles?\b/gi, ' '));
  distance = distance === null ? null : Math.round(distance * 100) / 100;
  return { kind: 'cardio', machine, name: name || 'Cardio', minutes, distance, note: notes.join(' ') };
}

const SETS_REPS =
  /(\d{1,3})(?:\s*(?:-|to)\s*\d{1,2})?\s*(?:sets?\s*(?:of|x|,|:|-)?|x)\s*(\d{1,4})(?:\s*(?:-|to)\s*(\d{1,4}))?\s*(seconds?|secs?|s|minutes?|mins?|reps?|yards?|yds?|feet|ft|met(?:er|re)s?|m)?(?![a-z\d])/i;
const REPS_SETS = /(\d{1,3})(?:\s*(?:-|to)\s*(\d{1,3}))?\s*reps?\s*(?:x|,|for|-)?\s*(\d{1,2})\s*sets?/i;
const ALL_OUT = /(\d{1,2})\s*(?:sets?\s*(?:of|x|to)?|x)\s*(?:to\s*)?(amrap|max(?: reps)?|failure|as many as (?:you can|possible))/i;

function readWeights(text: string): TextWeights | null {
  const notes: string[] = [];
  let rest = text;
  const take = (re: RegExp, note?: (m: RegExpExecArray) => string): RegExpExecArray | null => {
    const m = re.exec(rest);
    if (!m) return null;
    rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
    if (note) notes.push(note(m));
    return m;
  };
  // These have numbers of their own, so they come out before the sets and reps are looked for.
  take(/\(?\s*(?:w(?:ith)?\/?\s*)?(?:rest\s*:?\s*(\d+(?:\s*-\s*\d+)?)\s*(s|secs?|seconds?|m|mins?|minutes?)|(\d+(?:\s*-\s*\d+)?)\s*(s|secs?|seconds?|m|mins?|minutes?)\s*(?:of\s+)?rest)\b\s*(?:between sets)?\s*\)?/i, (m) => {
    const unit = /^m/i.test(m[2] ?? m[4]) ? 'min' : 'sec';
    return `Rest ${(m[1] ?? m[3]).replace(/\s/g, '')} ${unit}.`;
  });
  take(/@?\s*\brpe\s*:?\s*(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)/i, (m) => `RPE ${m[1].replace(/\s/g, '')}.`);
  take(/@?\s*(\d{2,3})(?:\s*-\s*(\d{2,3}))?\s*%(?:\s*(?:of\s*)?(?:1\s*rm|max))?/i, (m) => `${m[1]}${m[2] ? ` to ${m[2]}` : ''}% of your best.`);
  take(/\(?\s*(?:\/\s*|\b(?:each|per|e\/)\s*)(side|leg|arm)\b\s*\)?/i, (m) => `Each ${m[1].toLowerCase()}.`);

  let weightLb: number | null = null;
  const w =
    take(/(?:@|\bat\b|\bwith\b|\bw\/)?\s*(\d{1,4}(?:[.,]\d+)?)\s*(lbs?|pounds?|#|kgs?|kilos?)(?![a-z])\.?/i) ??
    // "3x10x135" and "3x10 @ 135".
    take(/(?<=\d\s*x\s*\d{1,3}\s*)x\s*(\d{2,4})(?!\s*(?:s|sec|min|rep))(?![\d.])/i) ??
    take(/@\s*(\d{1,4}(?:[.,]\d+)?)(?!\s*(?:s|sec|min|rep|%))(?![\d.])/i);
  if (w) {
    const value = num(w[1]) * (/^k/i.test(w[2] ?? '') ? LB_PER_KG : 1);
    if (value > 0 && value <= 2000) weightLb = /^k/i.test(w[2] ?? '') ? Math.max(2.5, round(value, 2.5)) : value;
  }
  take(/\(?\b(?:body\s?weight|bw)\b\)?(?=\s*(?:$|[,;)x]|\d))/i);

  let sets: number | null = null;
  let reps: number | null = null;
  let timed = false;
  const lowHigh = (low: string, high: string | undefined, what: string) => {
    if (high && Number(high) > Number(low)) notes.push(`${low} to ${high} ${what}.`);
    return Number(low);
  };
  let m: RegExpExecArray | null;
  if ((m = take(REPS_SETS))) {
    reps = lowHigh(m[1], m[2], 'reps');
    sets = Number(m[3]);
  } else if ((m = take(ALL_OUT))) {
    sets = Number(m[1]);
    notes.push('As many good reps as you can.');
  } else if ((m = take(SETS_REPS))) {
    sets = Number(m[1]);
    const unit = (m[4] ?? '').toLowerCase();
    if (/^(?:s|sec)/.test(unit)) {
      timed = true;
      reps = lowHigh(m[2], m[3], 'seconds');
    } else if (/^min/.test(unit)) {
      timed = true;
      reps = Number(m[2]) * 60;
    } else if (/^(?:y|f|m)/.test(unit)) {
      reps = 1;
      notes.push(`${m[2]} ${unit} each set.`);
    } else {
      reps = lowHigh(m[2], m[3], 'reps');
      // "5x5 225" and "4x8 (135)": the number after them is the weight.
      const load = weightLb === null ? /^\s*\(?\s*(\d{2,4}(?:\.\d+)?)\s*\)?(?=\s*(?:$|[a-z]))/i.exec(rest.slice(m.index)) : null;
      if (load && Number(load[1]) >= 15 && Number(load[1]) <= 2000) {
        weightLb = Number(load[1]);
        rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + load[0].length)}`;
      }
      // "3 x 12, 10, 8": a number for each set. The lowest is what every set reaches.
      const more = /^\s*((?:[,/]\s*\d{1,3}\s*(?!\s*(?:x|lb|kg|sets?)))+)/i.exec(rest.slice(m.index));
      const all = more ? [m[2], ...(more[1].match(/\d+/g) ?? [])].map(Number) : [];
      if (more && all.length === sets) {
        notes.push(`Sets of ${all.join(', ')}.`);
        reps = Math.min(...all);
        rest = rest.replace(more[1], ' ');
      }
    }
  } else {
    if ((m = take(/(\d{1,2})\s*sets?\b/i))) sets = Number(m[1]);
    if ((m = take(/(\d{1,3})(?:\s*(?:-|to)\s*(\d{1,3}))?\s*reps?\b/i))) reps = lowHigh(m[1], m[2], 'reps');
    else if ((m = take(/(\d{1,3})\s*(seconds?|secs?|s|minutes?|mins?)(?![a-z])/i))) {
      timed = true;
      reps = Number(m[1]) * (/^m/i.test(m[2]) ? 60 : 1);
    }
  }
  const name = nameFrom(rest);
  if (!/[a-z]{2}/i.test(name)) return null;
  if (sets === null && timed && (reps ?? 0) >= LONG_ENOUGH_MIN * 60) return null;
  const known = sets !== null || reps !== null || weightLb !== null;
  // With no numbers at all it is only taken for an exercise when it is one Valere knows. Otherwise it is a remark.
  if (!known && (wordsOf(name).length > 6 || !hasWrittenGuide(name))) return null;
  // A long sentence that happens to have a number in it is a remark too.
  if (wordsOf(name).length > 9) return null;
  return { kind: 'weights', name, sets, reps, timed, weightLb, note: notes.join(' ').slice(0, MAX_NOTE) };
}

/** One exercise or one bit of cardio, or null when it isn't either. */
export function readMove(raw: string): TextMove | null {
  const text = raw.trim();
  if (!text) return null;
  // "Rounds" are sets.
  if (/\d\s*rounds?\b/i.test(text)) return readMove(text.replace(/(\d)\s*rounds?\b/gi, '$1 sets'));
  const setsWritten = SETS_REPS.test(text) || REPS_SETS.test(text) || ALL_OUT.test(text) || /\d\s*sets?\b/i.test(text);
  // "Run 6 x 400 m" is one run. "Farmer walk 3 x 40 m" is an exercise.
  if (!setsWritten || (INTERVALS.test(text) && /\b(?:run\w*|sprints?|row(?:er|ing)?|swim\w*|jog\w*|repeats|intervals)\b/i.test(text))) {
    const cardio = readCardio(text);
    if (cardio) return cardio;
  }
  return readWeights(text);
}

// ---------- The whole text ----------

const BULLET = /^\s*(?:(?:[-–—•·*▪◦●>]+|\[\s?\]|☐|\(?\d{1,2}[.)](?!\d)|[a-d]\d[.):]?|[a-d][.)])\s+)+/i;

function clean(line: string): string {
  return line
    .replace(/[×✕✖]/g, 'x')
    .replace(/(\d)\s*\*\s*(\d)/g, '$1x$2')
    .replace(/[–—]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/\*\*|__|^#+\s*/g, '')
    .replace(BULLET, '')
    .trim();
}

/** A row out of a spreadsheet: "Bench press | 3 | 10 | 95". */
function fromCells(line: string): string {
  if (!/[\t|]/.test(line)) return line;
  const cells = line.split(/[\t|]/).map((c) => c.trim()).filter(Boolean);
  const [name, sets, reps, weight] = cells;
  if (cells.length >= 3 && /[a-z]/i.test(name) && /^\d{1,2}$/.test(sets) && /^\d/.test(reps)) {
    const load = weight && /^\d+(?:\.\d+)?$/.test(weight) ? ` @ ${weight}` : weight ? ` ${weight}` : '';
    return `${name} ${sets}x${reps}${load} ${cells.slice(4).join(' ')}`;
  }
  return cells.join(' ');
}

/** Things listed on one line. A comma only parts two of them when a name comes after it. */
function pieces(s: string): string[] {
  return s
    .split(/\s*(?:[,;+]|\bthen\b)\s*(?=[a-z])/i)
    .filter((p) => p.trim())
    .flatMap((p) => {
      // "Squat 5x5 200 bench 5x5 95" has nothing between them, so each one starts at its name.
      const many = p.match(/[a-z][^\d]*\d{1,2}\s*x\s*\d{1,3}(?:\s*(?:lbs?|kgs?|secs?|s|reps?|[^a-z])+(?=\s|$))?/gi) ?? [];
      return many.length > 1 && many.length === (p.match(/\d\s*x\s*\d/gi) ?? []).length ? many : [p];
    });
}

/** `line` is how a day was opened, when it said something about the day: shown again if nothing could be read under it. */
type Opened = TextDay & { named: boolean; line: string };

export function readPlanText(text: string): TextPlan {
  const days: Opened[] = [];
  const left: string[] = [];
  let moreWeeks = false;
  // `named` when a day of the week or a number opened it: a heading like "Core" inside it is then only a part of it.
  let day: Opened | null = null;
  const open = (on: number[], title: string, named: boolean, line = '') => {
    day = { on, title, moves: [], named, line };
    days.push(day);
    return day;
  };

  for (const raw of text.slice(0, MAX_PLAN_TEXT).split(/\r?\n/)) {
    let line = clean(fromCells(raw));
    if (!/[a-z0-9]/i.test(line)) continue;

    const week = WEEK.exec(line);
    if (week) {
      if (Number(week[1]) > 1 && days.some((d) => d.moves.length)) {
        moreWeeks = true;
        break;
      }
      continue;
    }

    const head = dayHead(line);
    if (head) {
      const rest = head.rest.replace(/^[\s:.\-,)(]+/, '').replace(/^([^()]*)\)/, '$1').trim();
      if (REST.test(rest)) {
        day = null;
        continue;
      }
      // "Push: bench 3x8, dips 3x10" has a name, then the work.
      const colon = rest.indexOf(':');
      const before = colon > 0 && !/\d/.test(rest.slice(0, colon)) ? rest.slice(0, colon).trim() : '';
      const work = before ? rest.slice(colon + 1) : rest;
      const moves = /\d/.test(work) || pieces(work).length > 1 ? pieces(work).map((p) => ({ p, move: readMove(p) })) : [];
      // "Sat: Long run: 6 miles": what it is comes from its name.
      if (before && moves.length === 1 && !moves[0].move) moves[0].move = readMove(`${before} ${work}`);
      const found = moves.some((x) => x.move);
      const title = nameFrom(found ? before : rest.replace(/:\s*$/, '')).replace(/[()]/g, '').trim();
      const opened: TextDay = open(head.on, title.slice(0, MAX_NAME), true, title ? line : '');
      if (found) {
        for (const x of moves) {
          if (x.move) opened.moves.push(x.move);
          else left.push(x.p.trim());
        }
      }
      continue;
    }

    if (REST.test(line) || SECTION.test(line)) continue;
    const current = day as Opened | null;
    if (isTitle(line) || (/:\s*$/.test(line) && !/\d/.test(line) && wordsOf(line).length <= 6)) {
      const title = nameFrom(line.replace(/:\s*$/, ''));
      if (current && !current.moves.length && !current.title) current.title = title;
      else if (!current?.named) open([], title, false);
      continue;
    }

    // "Lower A: back squat 3x5, RDL 3x8".
    const named = /^([^:\d]{2,40}):\s*(?=\S)/.exec(line);
    if (named && isTitle(named[1]) && !CARDIO_WORDS.test(named[1]) && pieces(line.slice(named[0].length)).some(readMove)) {
      if (!current?.named) open([], nameFrom(named[1]), false);
      line = line.slice(named[0].length);
    }
    const parts = pieces(line).map((p) => ({ p: p.trim(), move: readMove(p) }));
    const whole = parts.every((x) => x.move) ? null : readMove(line);
    const moves = whole ? [{ p: line, move: whole }] : parts;
    if (!moves.some((x) => x.move)) {
      left.push(line);
      continue;
    }
    const into: TextDay = (day as TextDay | null) ?? open([], '', false);
    for (const x of moves) {
      if (x.move) into.moves.push(x.move);
      else left.push(x.p);
    }
  }
  for (const d of days) if (!d.moves.length && d.line) left.push(d.line);
  return {
    days: days.filter((d) => d.moves.length).map(({ on, title, moves }) => ({ on, title, moves })),
    left: left.map((l) => l.slice(0, 200)),
    moreWeeks,
  };
}
