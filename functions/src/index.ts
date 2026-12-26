// Valere's server code. Everything that changes group membership runs here, so
// the database rules can trust users/{uid}.groupIds.
//
// Deploy:  firebase deploy --only functions
// Claude:  no API key. generatePlan, identifyEquipment, askVal and weekReview run
//          as the valere-functions service account and sign in to the Claude API
//          with Workload Identity Federation (see SETUP.md). Its IDs go in
//          functions/.env.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { oidcFederationProvider } from '@anthropic-ai/sdk/lib/credentials/oidc-federation';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { pushNudge, readAddress } from './nudge-push.js';
import { AnswerSchema, ASK_SYSTEM_PROMPT, buildAskPrompt, cleanAnswer, parseAsk } from './ask.js';
import { buildPrompt, parseHistory, parseRunWeek, planSystemPrompt, SCAN_PROMPT, SCAN_SYSTEM_PROMPT } from './prompt.js';
import { nextUse } from './usage.js';
import { buildReviewPrompt, cleanReview, parseWeekFacts, REVIEW_SYSTEM_PROMPT, ReviewSchema } from './week-review.js';

initializeApp();
const db = getFirestore();

const PLAN_MODEL = process.env.VALERE_PLAN_MODEL || 'claude-opus-5-5';
const SCAN_MODEL = process.env.VALERE_SCAN_MODEL || PLAN_MODEL;
const ASK_MODEL = process.env.VALERE_ASK_MODEL || PLAN_MODEL;
const REVIEW_MODEL = process.env.VALERE_REVIEW_MODEL || PLAN_MODEL;
// Scans per person per day (UTC). Keeps one stuck shutter button from running up the bill.
const SCANS_PER_DAY = Number(process.env.VALERE_SCANS_PER_DAY) || 40;
const QUESTIONS_PER_DAY = Number(process.env.VALERE_QUESTIONS_PER_DAY) || 20;
// The app asks once a week and keeps the answer. The room above that is for a second phone, or a set fixed afterwards.
const REVIEWS_PER_DAY = 5;
// About 3.7 MB of JPEG. The app sends photos shrunk to 1280 px, which are far smaller.
const MAX_IMAGE_BASE64 = 5_000_000;
// The Google service account generatePlan runs as. The Claude Console federation
// rule matches this account's email and unique ID.
const FUNCTIONS_SERVICE_ACCOUNT = process.env.VALERE_FUNCTIONS_SA || 'valere-functions@valere-b5411.iam.gserviceaccount.com';
const ANTHROPIC_AUDIENCE = 'https://api.anthropic.com';

/** What a member shares with a group. Each maps to a list of group ids on users/{uid}. */
const SHARING_FIELDS = {
  progress: 'progressGroupIds',
  workouts: 'workoutGroupIds',
  health: 'healthGroupIds',
  log: 'logGroupIds',
} as const;
type SharingKey = keyof typeof SHARING_FIELDS;
type Sharing = Record<SharingKey, boolean>;

/**
 * What to share on joining or starting a group. New app builds send `share`.
 * Builds from before crews and families merged send `consent` (true only after
 * the old family consent screen) or a `kind` of 'family' on create; those keep
 * the old family terms: progress, workouts and logging, never health.
 */
function sharingFrom(data: unknown, legacyFamily: boolean): Sharing {
  const d = (data ?? {}) as { share?: Partial<Record<SharingKey, unknown>> };
  if (d.share && typeof d.share === 'object') {
    return {
      progress: d.share.progress !== false,
      workouts: d.share.workouts === true,
      health: d.share.health === true,
      log: d.share.log === true,
    };
  }
  return { progress: true, workouts: legacyFamily, health: false, log: legacyFamily };
}

/** users/{uid} changes for joining (with these choices) or leaving a group. */
function membershipUpdate(groupId: string, add: boolean, sharing?: Sharing) {
  const union = FieldValue.arrayUnion(groupId);
  const remove = FieldValue.arrayRemove(groupId);
  const out: Record<string, FieldValue> = { groupIds: add ? union : remove };
  for (const [key, field] of Object.entries(SHARING_FIELDS) as [SharingKey, string][]) {
    // Leaving takes back every kind of sharing with that group.
    if (!add) out[field] = remove;
    else if (sharing?.[key]) out[field] = union;
  }
  if (!add) out.familyIds = remove;
  return out;
}

function uidOf(req: CallableRequest): string {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  return req.auth.uid;
}

function newCode(): string {
  // No 0/O or 1/I, so codes are easy to read out loud.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(8)].map((b) => alphabet[b % alphabet.length]).join('');
}

export const createGroup = onCall(async (req) => {
  const uid = uidOf(req);
  // `kind` is only sent by builds from before crews and families merged.
  const legacyFamily = req.data?.kind === 'family';
  const name = String(req.data?.name ?? '').trim().slice(0, 60) || 'My group';
  const sharing = sharingFrom(req.data, legacyFamily);

  const ref = db.collection('groups').doc();
  await db.runTransaction(async (tx) => {
    // Codes are unique: retry on the very rare clash.
    let code = newCode();
    for (let i = 0; i < 5; i++) {
      const clash = await tx.get(db.collection('groups').where('inviteCode', '==', code).limit(1));
      if (clash.empty) break;
      code = newCode();
    }
    tx.set(ref, {
      name,
      inviteCode: code,
      createdBy: uid,
      memberIds: [uid],
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(db.collection('users').doc(uid), membershipUpdate(ref.id, true, sharing), { merge: true });
  });
  return { groupId: ref.id };
});

export const joinGroup = onCall(async (req) => {
  const uid = uidOf(req);
  const code = String(req.data?.code ?? '').trim().toUpperCase();
  if (code.length < 4) throw new HttpsError('invalid-argument', 'Enter the invite code.');

  const found = await db.collection('groups').where('inviteCode', '==', code).limit(1).get();
  if (found.empty) throw new HttpsError('not-found', 'No group found for that code.');
  const ref = found.docs[0].ref;
  const sharing = sharingFrom(req.data, req.data?.consent === true);

  await db.runTransaction(async (tx) => {
    const g = await tx.get(ref);
    if (!g.exists) throw new HttpsError('not-found', 'No group found for that code.');
    tx.update(ref, { memberIds: FieldValue.arrayUnion(uid) });
    tx.set(db.collection('users').doc(uid), membershipUpdate(ref.id, true, sharing), { merge: true });
  });
  return { groupId: ref.id };
});

export const leaveGroup = onCall(async (req) => {
  const uid = uidOf(req);
  const groupId = String(req.data?.groupId ?? '');
  if (!groupId) throw new HttpsError('invalid-argument', 'groupId is required.');
  const ref = db.collection('groups').doc(groupId);

  await db.runTransaction(async (tx) => {
    const g = await tx.get(ref);
    if (!g.exists) return;
    const members = (g.get('memberIds') as string[]).filter((m) => m !== uid);
    if (members.length === 0) tx.delete(ref);
    else tx.update(ref, { memberIds: members, consented: FieldValue.arrayRemove(uid) });
    // Sharing stops as soon as this lands: the rules read these lists.
    tx.set(db.collection('users').doc(uid), membershipUpdate(groupId, false), { merge: true });
  });
  return { ok: true };
});

/**
 * One-time move from crews and families to one kind of group. Safe to run any
 * number of times, by anyone signed in (the app calls it on the Partners tab):
 * it only touches groups that still have the old `kind` field.
 *   - Family: every member already consented to share workouts and to be
 *     logged for, so they keep progress, workouts and logging. Health only for
 *     members who had turned on "share health data with family".
 *   - Crew: every member keeps progress. Logging stays as each member set it.
 * Then `kind` moves to `formerKind`, so a group is never moved twice.
 */
export const upgradeGroups = onCall(async (req) => {
  uidOf(req);
  const old = await db.collection('groups').where('kind', 'in', ['crew', 'family']).limit(200).get();
  let moved = 0;
  for (const g of old.docs) {
    const family = g.get('kind') === 'family';
    const members = (g.get('memberIds') as string[] | undefined) ?? [];
    const healthOn = family
      ? await Promise.all(
          members.map(async (m) => {
            const s = await db.doc(`users/${m}/health/settings`).get();
            return s.exists && s.get('shareWithFamily') === true;
          }),
        )
      : members.map(() => false);
    const batch = db.batch();
    members.forEach((m, i) => {
      const sharing: Sharing = { progress: true, workouts: family, log: family, health: healthOn[i] };
      const update = membershipUpdate(g.id, true, sharing);
      delete update.groupIds; // Membership is unchanged.
      batch.set(db.doc(`users/${m}`), update, { merge: true });
    });
    batch.update(g.ref, { formerKind: g.get('kind'), kind: FieldValue.delete() });
    await batch.commit();
    moved++;
  }
  return { moved };
});

// Deletes your account and everything stored about you: profile, plans,
// workouts, sleep, body measurements, health settings, your feedback posts and
// votes, nudges you sent or got, your phone's push address, and your sign-in. Leaves your groups first
// so nobody keeps a link to you.
export const deleteAccount = onCall(async (req) => {
  const uid = uidOf(req);
  const userRef = db.collection('users').doc(uid);
  const user = await userRef.get();
  const groupIds = (user.get('groupIds') as string[] | undefined) ?? [];

  for (const groupId of groupIds) {
    const ref = db.collection('groups').doc(groupId);
    // Nudges to or from you in this group.
    for (const field of ['from', 'to']) {
      const nudges = await ref.collection('nudges').where(field, '==', uid).get();
      await Promise.all(nudges.docs.map((d) => d.ref.delete()));
    }
    await db.runTransaction(async (tx) => {
      const g = await tx.get(ref);
      if (!g.exists) return;
      const members = ((g.get('memberIds') as string[]) ?? []).filter((m) => m !== uid);
      if (members.length === 0) tx.delete(ref);
      else tx.update(ref, { memberIds: members, consented: FieldValue.arrayRemove(uid) });
    });
    if ((await ref.get()).exists === false) await db.recursiveDelete(ref);
  }

  // Votes first, so tallyFeedbackVote takes them off other people's items.
  const votes = await db.collectionGroup('votes').where('uid', '==', uid).get();
  await Promise.all(votes.docs.map((d) => d.ref.delete()));
  const posts = await db.collection('feedback').where('authorId', '==', uid).get();
  for (const post of posts.docs) await db.recursiveDelete(post.ref);

  // Which day someone last alerted someone else's phone, in either direction.
  for (const field of ['from', 'to']) {
    const alerts = await db.collection('nudgeAlerts').where(field, '==', uid).get();
    await Promise.all(alerts.docs.map((d) => d.ref.delete()));
  }

  // users/{uid} and every subcollection under it (private, coach, plans,
  // sessions, activity, sleep, biometrics, health).
  await db.recursiveDelete(userRef);
  await db.collection('scanUsage').doc(uid).delete();
  await db.collection('valUsage').doc(uid).delete();

  await getAuth().deleteUser(uid).catch((e: { code?: string }) => {
    if (e.code !== 'auth/user-not-found') throw e;
  });
  return { ok: true };
});

/**
 * Sends a partner's nudge on to the other person's phone, if they turned that
 * on (see nudge-push.ts). nudgeAlerts/{from}_{to} holds the last day one was
 * sent, and no app can read or write it: the rules have no line for it.
 */
export const alertNudge = onDocumentCreated('groups/{groupId}/nudges/{nudgeId}', async (event) => {
  const outcome = await pushNudge(
    event.params.groupId,
    event.data?.data(),
    {
      members: async (id) => ((await db.doc(`groups/${id}`).get()).get('memberIds') as string[] | undefined) ?? null,
      address: async (uid) => readAddress((await db.doc(`users/${uid}/private/push`).get()).data()),
      displayName: async (uid) => String((await db.doc(`users/${uid}`).get()).get('displayName') ?? ''),
      claim: (from, to, day) =>
        db.runTransaction(async (tx) => {
          const ref = db.doc(`nudgeAlerts/${from}_${to}`);
          if ((await tx.get(ref)).get('day') === day) return false;
          tx.set(ref, { from, to, day });
          return true;
        }),
      forget: (uid, token) =>
        db.runTransaction(async (tx) => {
          const ref = db.doc(`users/${uid}/private/push`);
          if ((await tx.get(ref)).get('token') === token) tx.delete(ref);
        }),
      fetch,
    },
    new Date(),
  );
  // How it went, with nobody's name or address in it.
  if (outcome === 'failed') console.warn('alertNudge: could not send');
});

// Keeps each feedback item's up and down totals in step with its votes.
export const tallyFeedbackVote = onDocumentWritten('feedback/{feedbackId}/votes/{voterId}', async (event) => {
  const before = (event.data?.before.get('value') as number | undefined) ?? 0;
  const after = (event.data?.after.get('value') as number | undefined) ?? 0;
  if (before === after) return;
  const change = { up: (after === 1 ? 1 : 0) - (before === 1 ? 1 : 0), down: (after === -1 ? 1 : 0) - (before === -1 ? 1 : 0) };
  const ref = db.collection('feedback').doc(event.params.feedbackId);
  try {
    await ref.update({ up: FieldValue.increment(change.up), down: FieldValue.increment(change.down) });
  } catch {
    // The item was deleted; nothing to count.
  }
});

const PlanSchema = z.object({
  rationale: z.string(),
  days: z.array(
    z.object({
      dayOfWeek: z.number().int(),
      title: z.string(),
      exercises: z.array(
        z.object({
          name: z.string(),
          sets: z.number().int(),
          reps: z.number().int(),
          timed: z.boolean(),
          startWeightLb: z.number().nullable(),
          cue: z.string(),
        }),
      ),
      // Cardio after the lifts, or the whole day when exercises is empty.
      cardio: z.array(
        z.object({
          machine: z.enum(['treadmill', 'bike', 'elliptical', 'rower', 'stairs', 'outdoor', 'other']),
          name: z.string(),
          minutes: z.number().int(),
          inclinePct: z.number().nullable(),
          cue: z.string(),
          // Which of the week's runs this is, by its index in the request's runWeek. Null for any other cardio.
          runIndex: z.number().int().nullable(),
        }),
      ),
    }),
  ),
});

/**
 * A fresh Google-signed ID token for this function's service account, from the
 * metadata server. Google tokens carry a jti, so each exchange needs a new one.
 */
async function googleIdentityToken(): Promise<string> {
  const url =
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity' +
    `?audience=${encodeURIComponent(ANTHROPIC_AUDIENCE)}&format=full`;
  const res = await fetch(url, { headers: { 'Metadata-Flavor': 'Google' } });
  if (!res.ok) throw new Error(`Metadata server returned ${res.status}`);
  return res.text();
}

let claude: Anthropic | null = null;

/** Claude API client signed in with Workload Identity Federation, made once per instance. */
function claudeClient(): Anthropic {
  if (claude) return claude;
  const federationRuleId = process.env.ANTHROPIC_FEDERATION_RULE_ID;
  const organizationId = process.env.ANTHROPIC_ORGANIZATION_ID;
  if (!federationRuleId || !organizationId) {
    throw new HttpsError('unavailable', 'The AI coach is not connected yet.');
  }
  claude = new Anthropic({
    // The SDK caches the Claude token and exchanges a new Google token before it expires.
    credentials: oidcFederationProvider({
      identityTokenProvider: googleIdentityToken,
      federationRuleId,
      organizationId,
      serviceAccountId: process.env.ANTHROPIC_SERVICE_ACCOUNT_ID || undefined,
      workspaceId: process.env.ANTHROPIC_WORKSPACE_ID || undefined,
      baseURL: 'https://api.anthropic.com',
      fetch,
    }),
  });
  return claude;
}

export const generatePlan = onCall(
  { serviceAccount: FUNCTIONS_SERVICE_ACCOUNT, timeoutSeconds: 120, memory: '512MiB' },
  async (req) => {
    uidOf(req);
    const answers = req.data?.answers;
    if (!answers || typeof answers !== 'object') throw new HttpsError('invalid-argument', 'answers is required.');
    // This week's runs, from app builds that let Val choose their days. Older
    // builds send none, and a runWeek that is not exactly the expected shape
    // is ignored: the week is then planned as it always was.
    const runWeek = parseRunWeek(req.data?.runWeek);
    // What they have been lifting, from newer app builds. Without it the prompt is the one it always was.
    const history = parseHistory(req.data?.history);

    const client = claudeClient();
    try {
      const response = await client.beta.messages.parse({
        model: PLAN_MODEL,
        max_tokens: 16000,
        // If the model declines, the API retries on a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: betaZodOutputFormat(PlanSchema) },
        system: planSystemPrompt(answers, runWeek, history),
        messages: [{ role: 'user', content: buildPrompt(answers, runWeek, history) }],
      });
      if (response.stop_reason === 'refusal' || !response.parsed_output) {
        // The app falls back to its built-in starter plan.
        throw new HttpsError('unavailable', 'No plan produced.');
      }
      const plan = response.parsed_output;
      return {
        plan: {
          weekStart: typeof req.data?.weekStart === 'string' ? req.data.weekStart : null,
          source: 'ai',
          rationale: plan.rationale,
          days: plan.days
            .filter((d) => d.dayOfWeek >= 0 && d.dayOfWeek <= 6)
            .map((d) => ({
              id: `day-${d.dayOfWeek}`,
              ...d,
              cardio: d.cardio
                // A run from the request may be longer than other cardio; the app checks it against its own copy.
                .filter((c) => c.minutes > 0 && (c.minutes <= 120 || (runWeek !== null && c.runIndex !== null && c.minutes <= 600)))
                .slice(0, 3)
                // With no runs in the request, nothing comes back marked as one.
                .map((c) => ({ ...c, name: c.name.slice(0, 60), cue: c.cue.slice(0, 200), runIndex: runWeek ? c.runIndex : null })),
            }))
            .filter((d) => d.exercises.length > 0 || d.cardio.length > 0),
        },
      };
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      if (err instanceof Anthropic.RateLimitError) throw new HttpsError('resource-exhausted', 'Busy, try again shortly.');
      throw new HttpsError('internal', 'Plan service error.');
    }
  },
);

const LIMITS = z.enum(['knees', 'back', 'shoulders']);

const ScanSchema = z.object({
  message: z.string(),
  items: z.array(
    z.object({
      name: z.string(),
      kind: z.enum(['machine', 'cable', 'free_weight', 'bench_rack', 'cardio', 'other']),
      exercises: z.array(
        z.object({
          name: z.string(),
          slot: z.enum(['squat', 'push', 'pull', 'hinge', 'single_leg', 'core', 'press', 'other']),
          reps: z.number().int(),
          timed: z.boolean(),
          startWeightLb: z.number().nullable(),
          cue: z.string(),
          hardOn: z.array(LIMITS),
        }),
      ),
    }),
  ),
});

/**
 * Counts one use against today's allowance (UTC), or refuses with `message`
 * when it's used up. No database rule mentions these documents, so only the
 * functions can read or write them.
 */
async function takeUse(path: string, field: string, limit: number, message: string): Promise<void> {
  const ref = db.doc(path);
  const day = new Date().toISOString().slice(0, 10);
  await db.runTransaction(async (tx) => {
    const next = nextUse((await tx.get(ref)).data(), field, day, limit);
    if (!next) throw new HttpsError('resource-exhausted', message);
    tx.set(ref, { ...next, updatedAt: FieldValue.serverTimestamp() });
  });
}

/**
 * Looks at a photo of gym equipment and says what it is and what a beginner
 * can do on it. The photo is not stored; only the answer goes back.
 */
export const identifyEquipment = onCall(
  { serviceAccount: FUNCTIONS_SERVICE_ACCOUNT, timeoutSeconds: 90, memory: '512MiB' },
  async (req) => {
    const uid = uidOf(req);
    const image = req.data?.imageBase64;
    const mediaType = req.data?.mediaType ?? 'image/jpeg';
    if (typeof image !== 'string' || image.length < 100) throw new HttpsError('invalid-argument', 'Send a photo to scan.');
    if (image.length > MAX_IMAGE_BASE64) throw new HttpsError('invalid-argument', 'That photo is too large. Try again.');
    if (mediaType !== 'image/jpeg' && mediaType !== 'image/png' && mediaType !== 'image/webp') {
      throw new HttpsError('invalid-argument', 'Send a JPEG, PNG or WebP photo.');
    }
    await takeUse(`scanUsage/${uid}`, 'count', SCANS_PER_DAY, 'That’s a lot of scans for one day. Try again tomorrow.');

    const client = claudeClient();
    try {
      const response = await client.beta.messages.parse({
        model: SCAN_MODEL,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: betaZodOutputFormat(ScanSchema) },
        system: SCAN_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
              { type: 'text', text: SCAN_PROMPT },
            ],
          },
        ],
      });
      if (response.stop_reason === 'refusal' || !response.parsed_output) {
        throw new HttpsError('unavailable', 'Val couldn’t read that photo. Try another angle.');
      }
      const out = response.parsed_output;
      return {
        message: out.message.slice(0, 400),
        items: out.items.slice(0, 3).map((i) => ({
          name: i.name.slice(0, 80),
          kind: i.kind,
          exercises: i.exercises
            .filter((e) => e.reps > 0)
            .slice(0, 4)
            .map((e) => ({ ...e, name: e.name.slice(0, 80), cue: e.cue.slice(0, 200) })),
        })),
      };
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      if (err instanceof Anthropic.RateLimitError) throw new HttpsError('resource-exhausted', 'Busy, try again shortly.');
      throw new HttpsError('internal', 'Scan service error.');
    }
  },
);

/** One short structured answer from Val. A refusal, or anything not in the asked-for shape, is an error the app has its own words for. */
async function askClaude<S extends z.ZodType>(model: string, system: string, content: string, schema: S): Promise<z.infer<S>> {
  const client = claudeClient();
  try {
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: 'user', content }],
    });
    if (response.stop_reason === 'refusal' || !response.parsed_output) throw new HttpsError('unavailable', 'No answer produced.');
    return response.parsed_output;
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    if (err instanceof Anthropic.RateLimitError) throw new HttpsError('resource-exhausted', 'Busy, try again shortly.');
    throw new HttpsError('internal', 'Val could not answer.');
  }
}

/**
 * Ask Val: a short answer to one training question. Neither the question nor
 * the answer is stored or logged; only today's count is kept.
 */
export const askVal = onCall({ serviceAccount: FUNCTIONS_SERVICE_ACCOUNT, timeoutSeconds: 60, memory: '512MiB' }, async (req) => {
  const uid = uidOf(req);
  const ask = parseAsk(req.data);
  if (!ask) throw new HttpsError('invalid-argument', 'Ask one question, up to 300 characters.');
  await takeUse(`valUsage/${uid}`, 'questions', QUESTIONS_PER_DAY, `That’s ${QUESTIONS_PER_DAY} questions today, which is the limit. Ask again tomorrow.`);
  const answer = cleanAnswer(await askClaude(ASK_MODEL, ASK_SYSTEM_PROMPT, buildAskPrompt(ask), AnswerSchema));
  if (!answer) throw new HttpsError('unavailable', 'No answer produced.');
  return answer;
});

/**
 * Val's words for the weekly look-back. The app sends facts it worked out and
 * the changes its own rules allow; Val picks one and never adds another.
 */
export const weekReview = onCall({ serviceAccount: FUNCTIONS_SERVICE_ACCOUNT, timeoutSeconds: 60, memory: '512MiB' }, async (req) => {
  const uid = uidOf(req);
  const facts = parseWeekFacts(req.data?.facts);
  if (!facts) throw new HttpsError('invalid-argument', 'facts is required.');
  await takeUse(`valUsage/${uid}`, 'reviews', REVIEWS_PER_DAY, 'Enough looking back for one day.');
  const review = cleanReview(await askClaude(REVIEW_MODEL, REVIEW_SYSTEM_PROMPT, buildReviewPrompt(facts), ReviewSchema), facts);
  if (!review) throw new HttpsError('unavailable', 'No review produced.');
  return review;
});
