// The family space: what its screens show and check, kept free of storage and
// screens so it can be tested. Where it is kept: lib/family-store. Who can see
// it: firestore.rules and storage.rules.
import { mondayOf } from './plan';

/** Matches firestore.rules, storage.rules and functions/src/family.ts. */
export const LIMITS = {
  text: 2000,
  comment: 1000,
  photos: 4,
  photoBytes: 4 * 1024 * 1024,
  videoSeconds: 60,
  videoBytes: 150 * 1024 * 1024,
  familyBytes: 10 * 1024 * 1024 * 1024,
  nickname: 30,
  familyName: 40,
} as const;

export type ReactionId = 'love' | 'laugh' | 'clap' | 'hug' | 'pray';
export const REACTIONS: { id: ReactionId; emoji: string; label: string }[] = [
  { id: 'love', emoji: '❤️', label: 'Love' },
  { id: 'laugh', emoji: '😂', label: 'Ha ha' },
  { id: 'clap', emoji: '👏', label: 'Well done' },
  { id: 'hug', emoji: '🤗', label: 'Hug' },
  { id: 'pray', emoji: '🙏', label: 'Praying or thankful' },
];

export type ReportReason = 'unkind' | 'unsafe' | 'sexual' | 'stranger' | 'other';
export const REPORT_REASONS: { id: ReportReason; label: string }[] = [
  { id: 'unkind', label: 'It’s unkind or bullying' },
  { id: 'unsafe', label: 'Someone may be in danger' },
  { id: 'sexual', label: 'It’s sexual' },
  { id: 'stranger', label: 'I don’t know this person' },
  { id: 'other', label: 'Something else' },
];

export type FamilyPerson = { userId: string; name: string; organizer: boolean; joinedAt: string | null };
export type Family = {
  id: string;
  name: string;
  /** Everyone in it now, organizers first, then in the order they joined. */
  people: FamilyPerson[];
  /** Everyone's nickname, including people who left but whose posts are still there. */
  names: Record<string, string>;
  mediaBytes: number;
  /** Which of the family's keys is in use, and whether it has to change because someone went. See lib/family-keys. */
  memberIds: string[];
  keyEpoch: number;
  rekey: boolean;
};

export type FamilyMedia = {
  kind: 'photo' | 'video';
  /** Where the encrypted file is kept. Fetched with the reader's own sign-in, never a public link. */
  path: string;
  /** Opens that file and no other. Comes from inside the encrypted post. */
  key: string;
  /** Which file of which post it is, which opening it checks. */
  at: string;
  type: 'jpg' | 'mp4' | 'mov';
  width: number;
  height: number;
  /** Videos only. */
  seconds?: number;
};

/** `locked`: this phone couldn't open it. Its author and time still show. */
export type FamilyComment = { id: string; authorId: string; text: string; at: string; epoch: number; locked?: boolean };
export type FamilyPost = {
  id: string;
  authorId: string;
  text: string;
  /** The question of the week this answers. */
  question: string | null;
  media: FamilyMedia[];
  reactions: Record<string, ReactionId>;
  at: string;
  /** The latest few, oldest first, for the feed. */
  comments: FamilyComment[];
  commentCount: number;
  epoch: number;
  locked?: boolean;
};

/** What a person hides for themselves. Nobody else is told. */
export type FamilyHidden = { blocked: string[]; posts: string[] };
export const NOTHING_HIDDEN: FamilyHidden = { blocked: [], posts: [] };

// ---------- Reading data from the database ----------

type FamilyDoc = {
  name?: string;
  memberIds?: string[];
  organizerIds?: string[];
  people?: Record<string, { name?: string; joinedAt?: string }>;
  mediaBytes?: number;
  keyEpoch?: number;
  rekey?: boolean;
};

export function toFamily(id: string, d: FamilyDoc): Family {
  const people = d.people ?? {};
  const names = Object.fromEntries(Object.entries(people).map(([uid, p]) => [uid, p.name || 'Someone']));
  const list = (d.memberIds ?? []).map((userId) => ({
    userId,
    name: names[userId] ?? 'Someone',
    organizer: (d.organizerIds ?? []).includes(userId),
    joinedAt: people[userId]?.joinedAt ?? null,
  }));
  list.sort((a, b) => Number(b.organizer) - Number(a.organizer) || (a.joinedAt ?? '').localeCompare(b.joinedAt ?? ''));
  return { id, name: d.name || 'Our family', people: list, names, mediaBytes: d.mediaBytes ?? 0, memberIds: d.memberIds ?? [], keyEpoch: d.keyEpoch ?? 1, rekey: d.rekey === true };
}

export const isReaction = (x: unknown): x is ReactionId => REACTIONS.some((r) => r.id === x);

/** What a post holds before it is locked and after it is opened. */
export type PostBody = { text: string; question?: string; media?: { type: FamilyMedia['type']; key: string; width: number; height: number; seconds?: number }[] };

const TYPES = ['jpg', 'mp4', 'mov'];
const size = (x: unknown) => (typeof x === 'number' && x >= 1 && x <= 20000 ? Math.round(x) : 1000);

/**
 * A post's insides, once opened. The server can't check these, so this does:
 * it keeps only what the app understands, and works out where the files are
 * instead of being told.
 */
export function readBody(raw: unknown, p: { familyId: string; authorId: string; postId: string }): Pick<FamilyPost, 'text' | 'question' | 'media'> {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const media = (Array.isArray(d.media) ? d.media : [])
    .slice(0, LIMITS.photos)
    .flatMap((m, i): FamilyMedia[] => {
      if (!TYPES.includes(m?.type) || typeof m.key !== 'string') return [];
      const video = m.type !== 'jpg';
      return [
        {
          kind: video ? 'video' : 'photo',
          type: m.type,
          key: m.key,
          path: mediaPath(p.familyId, p.authorId, p.postId, i),
          at: fileContext(p.familyId, p.postId, i),
          width: size(m.width),
          height: size(m.height),
          ...(video ? { seconds: typeof m.seconds === 'number' ? Math.min(LIMITS.videoSeconds, Math.max(0, Math.round(m.seconds))) : 0 } : {}),
        },
      ];
    });
  return {
    text: typeof d.text === 'string' ? d.text.slice(0, LIMITS.text) : '',
    question: typeof d.question === 'string' && d.question ? d.question.slice(0, 160) : null,
    media,
  };
}

/** A post this phone can't open: the author, the time, and nothing else. */
export const LOCKED_BODY = { text: '', question: null, media: [], locked: true } as const;

// ---------- What each person sees ----------

/** Drops posts, comments and reactions from people you blocked, and posts you reported. */
export function visiblePosts(posts: FamilyPost[], hidden: FamilyHidden): FamilyPost[] {
  const blocked = new Set(hidden.blocked);
  return posts
    .filter((p) => !blocked.has(p.authorId) && !hidden.posts.includes(p.id))
    .map((p) => {
      const comments = p.comments.filter((c) => !blocked.has(c.authorId));
      return {
        ...p,
        comments,
        commentCount: Math.max(comments.length, p.commentCount - (p.comments.length - comments.length)),
        reactions: Object.fromEntries(Object.entries(p.reactions).filter(([uid]) => !blocked.has(uid))) as Record<string, ReactionId>,
      };
    });
}

/** Your reaction, after a tap: the same one again takes it back. */
export function tapReaction(post: FamilyPost, me: string, tapped: ReactionId): { post: FamilyPost; reaction: ReactionId | null } {
  const reactions = { ...post.reactions };
  const reaction = reactions[me] === tapped ? null : tapped;
  if (reaction) reactions[me] = reaction;
  else delete reactions[me];
  return { post: { ...post, reactions }, reaction };
}

export function reactionCount(post: FamilyPost, id: ReactionId): number {
  return Object.values(post.reactions).filter((r) => r === id).length;
}

/** "You, Nan and 2 others", you first. Null when nobody has reacted. */
export function whoReacted(post: FamilyPost, family: Family, me: string): string | null {
  const ids = Object.keys(post.reactions).sort((a, b) => Number(b === me) - Number(a === me));
  const names = ids.map((id) => (id === me ? 'You' : (family.names[id] ?? 'Someone')));
  if (!names.length) return null;
  if (names.length === 1) return names[0];
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
}

/** The author or an organizer can delete a post or comment. The rules check the same. */
export function canDelete(authorId: string, family: Family, me: string): boolean {
  return authorId === me || family.people.some((p) => p.userId === me && p.organizer);
}

/** "Just now", "12 minutes ago", "Yesterday", "Tuesday", "Dec 3". */
export function whenPosted(iso: string, now: Date): string {
  const then = new Date(iso);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  // Rounded, because a day the clocks change is 23 or 25 hours long.
  const days = Math.round((midnight(now) - midnight(then)) / 86400000);
  if (days === 0) return `${Math.floor(minutes / 60)} hour${minutes < 120 ? '' : 's'} ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return then.toLocaleDateString(undefined, { weekday: 'long' });
  return then.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(then.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

// ---------- Invites ----------

export const CODE_LENGTH = 16;

/** "ABCD-2345-EFGH-6789": easier to read out and to type. */
export function showCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? '';
}

/** What someone typed, as the code itself. The whole invite message can be pasted in: the code is found in it. */
export function cleanCode(typed: string): string {
  const whole = /(?:^|[^A-Z0-9])((?:[A-Z0-9]{4}[-\u2010-\u2015 ]){3}[A-Z0-9]{4})(?![A-Z0-9])/.exec(typed);
  return (whole?.[1] ?? typed).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
}

export function inviteMessage(family: Family, me: string, code: string, expiresAt: string): string {
  const until = new Date(expiresAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  return [
    `${family.names[me] ?? 'Your family'} is inviting you to “${family.name}”, a private place for our family to share messages and pictures.`,
    '',
    '1. Get the Valentior app and sign in.',
    '2. Tap “Join my family”.',
    `3. Paste this message, or type the code: ${showCode(code)}`,
    '',
    `The code works until ${until}. It’s only for family, so please don’t pass it on.`,
  ].join('\n');
}

// ---------- The question of the week ----------

/** Something easy to answer for a seven-year-old's grown-up and a great-grandparent alike. */
export const QUESTIONS = [
  'What made you laugh this week?',
  'What can you see out of your window right now?',
  'What are you cooking this week?',
  'Which song have you had in your head?',
  'What’s the best thing you ate lately?',
  'What did you do as a kid that nobody does now?',
  'Who did something kind for you this week?',
  'What are you looking forward to?',
  'What’s one thing in your home with a story behind it?',
  'What did you learn this week?',
  'Where would you take us all for one day?',
  'What’s the weather doing where you are?',
  'What’s your favorite spot in your house?',
  'What are you reading, watching or listening to?',
  'What was your first job?',
  'What do you miss most about when we’re together?',
  'What’s growing, blooming or falling outside your door?',
  'What did you make or fix lately?',
  'Which family recipe should never be lost?',
  'What’s the bravest thing you did this month?',
  'What are you thankful for today?',
  'What did you want to be when you grew up?',
  'Can you show us your shoes right now?',
  'What’s the oldest photo you can find today?',
  'What’s a saying our family always uses?',
  'What did you do last Saturday?',
  'Which animal have you met lately?',
  'What’s one small win from this week?',
  'What’s on your kitchen table right now?',
  'Who in the family do you take after, and how?',
  'What was the best trip you ever took?',
  'What game should we play next time we’re together?',
  'What does your morning look like?',
  'What do you wish you’d asked your grandparents?',
  'What’s the funniest thing a child has said to you?',
  'What’s your favorite thing about where you live?',
  'What are you practicing or trying to get better at?',
  'Which holiday memory is your favorite?',
  'What’s one thing you’d tell your ten-year-old self?',
  'How do you take your tea or coffee, or what do you drink instead?',
] as const;

/** The same question for the whole family from Monday to Sunday, a new one each week. */
export function questionOfTheWeek(now: Date): string {
  const weeks = Math.round(Date.parse(`${mondayOf(now)}T00:00:00Z`) / (7 * 86400000));
  return QUESTIONS[((weeks % QUESTIONS.length) + QUESTIONS.length) % QUESTIONS.length];
}

// ---------- Pictures and videos ----------

/** Always ".bin": whether it is a picture or a video is nobody else's business. */
export function mediaPath(familyId: string, userId: string, postId: string, index: number): string {
  return `families/${familyId}/${userId}/${postId}/${index}.bin`;
}

/** Which file of which post: tied into the file when it is encrypted. */
export const fileContext = (familyId: string, postId: string, index: number) => `${familyId}/${postId}/${index}`;

/** "0:24". */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** A picked video that fits, or why it doesn't, in words. */
export function checkVideo(v: { durationMs: number | null | undefined; bytes: number }): { seconds: number } | { error: string } {
  const seconds = Math.round((v.durationMs ?? 0) / 1000);
  // Phones stop a "one minute" clip a moment late.
  if (seconds > LIMITS.videoSeconds + 1) {
    return { error: `That video is ${clock(seconds)} long. Videos can be up to a minute, so trim it in your photos app and pick it again.` };
  }
  if (v.bytes > LIMITS.videoBytes) {
    return { error: `That video is too big to send (${Math.round(v.bytes / 1024 / 1024)} MB). Try a shorter one, or record it at a lower quality.` };
  }
  return { seconds: Math.min(seconds, LIMITS.videoSeconds) };
}

/** Shown once a family has used most of its room. Null before that. */
export function roomLeft(family: Family): string | null {
  const used = family.mediaBytes / LIMITS.familyBytes;
  if (used < 0.8) return null;
  if (used >= 1) return 'Your family’s space for pictures and videos is full. Delete some older posts to add more.';
  return `Your family’s space for pictures and videos is ${Math.floor(used * 100)}% full.`;
}

/** Reads and writes parts of a file. `expo-file-system` file handles fit this. */
export type FileBytes = { size: number; read(offset: number, length: number): Uint8Array; write(offset: number, bytes: Uint8Array): void };

const MAX_INDEX_BYTES = 24 * 1024 * 1024;

/**
 * Phones write where a video was filmed into the file. This blanks it, in
 * place, so a clip filmed at home doesn't carry the address with it. The place
 * is text like "+37.0000-086.0000+100.000/" in the file's "moov" index, for
 * iPhone and Android alike; some apps add a "loci" box of numbers, or
 * "GPSLatitude" in a block of text. Tracks that log a whole journey, as
 * dashcams and drones make, are not looked for. Returns how many it blanked.
 */
export function blankPlace(file: FileBytes): number {
  let at = 0;
  let blanked = 0;
  while (at + 8 <= file.size) {
    const head = file.read(at, 16);
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    let size = view.getUint32(0);
    const kind = String.fromCharCode(head[4], head[5], head[6], head[7]);
    if (size === 1 && head.length >= 16) size = view.getUint32(8) * 2 ** 32 + view.getUint32(12);
    if (size === 0) size = file.size - at;
    if (size < 8 || at + size > file.size) throw new Error('Not a video file Valentior can read.');
    if (kind === 'moov' || kind === 'meta' || kind === 'udta' || kind === 'uuid') {
      if (size > MAX_INDEX_BYTES) throw new Error('Not a video file Valentior can read.');
      const box = file.read(at, size);
      for (const [start, end] of placesIn(box)) {
        // Digits only, so the text stays the right shape and length: "+00.0000-000.0000/".
        const zeros = box.slice(start, end).map((b) => (isDigit(b) ? 48 : b));
        file.write(at + start, zeros);
        blanked++;
      }
      for (const [start, end] of placeBoxesIn(box)) {
        file.write(at + start, new Uint8Array(end - start));
        blanked++;
      }
    }
    at += size;
  }
  return blanked;
}

const isDigit = (b: number) => b >= 48 && b <= 57;
const isSign = (b: number) => b === 43 || b === 45;

const letters = (b: Uint8Array, at: number, word: string) => {
  for (let i = 0; i < word.length; i++) if (b[at + i] !== word.charCodeAt(i)) return false;
  return true;
};

/** The insides of every "loci" box: a place name and its longitude, latitude and height as numbers. All zeros is still a valid one. */
function placeBoxesIn(b: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 4; i + 10 < b.length; i++) {
    if (b[i] !== 108 || !letters(b, i, 'loci')) continue;
    const size = b[i - 4] * 2 ** 24 + b[i - 3] * 2 ** 16 + b[i - 2] * 2 ** 8 + b[i - 1];
    // After its size, name, version and language.
    if (size > 14 && i - 4 + size <= b.length) out.push([i + 10, i - 4 + size]);
  }
  return out;
}

/** Every "+12.34-056.78+90/" in some bytes, as start and end. Written by hand: turning megabytes into text for a pattern is slow on a phone. */
function placesIn(b: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < b.length - 8; i++) {
    if (b[i] === 71 && (letters(b, i, 'GPSLatitude') || letters(b, i, 'GPSLongitude'))) {
      // The value follows its name: GPSLatitude="37,7.404N" or >37,7.404N<.
      out.push([i, Math.min(b.length, i + 40)]);
      continue;
    }
    if (!isSign(b[i]) || !isDigit(b[i + 1])) continue;
    let j = i;
    let parts = 0;
    let dots = 0;
    while (j < b.length && j - i < 60 && (isSign(b[j]) || isDigit(b[j]) || b[j] === 46)) {
      if (isSign(b[j])) parts++;
      if (b[j] === 46) dots++;
      j++;
    }
    if (parts >= 2 && parts <= 3 && dots >= 1 && b[j] === 47) {
      out.push([i, j]);
      i = j;
    }
  }
  return out;
}
