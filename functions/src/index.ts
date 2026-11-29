// Valere's server code. Everything that changes group membership runs here, so
// the database rules can trust users/{uid}.groupIds and familyIds.
//
// Deploy:  firebase deploy --only functions
// Claude:  no API key. generatePlan runs as the valere-functions service account
//          and signs in to the Claude API with Workload Identity Federation
//          (see SETUP.md). Its IDs go in functions/.env.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { oidcFederationProvider } from '@anthropic-ai/sdk/lib/credentials/oidc-federation';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { buildPrompt, SYSTEM_PROMPT } from './prompt.js';

initializeApp();
const db = getFirestore();

const PLAN_MODEL = process.env.VALERE_PLAN_MODEL || 'claude-opus-5-5';
// The Google service account generatePlan runs as. The Claude Console federation
// rule matches this account's email and unique ID.
const FUNCTIONS_SERVICE_ACCOUNT = process.env.VALERE_FUNCTIONS_SA || 'valere-functions@valere-b5411.iam.gserviceaccount.com';
const ANTHROPIC_AUDIENCE = 'https://api.anthropic.com';

type Kind = 'crew' | 'family';

function uidOf(req: CallableRequest): string {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  return req.auth.uid;
}

function newCode(): string {
  // No 0/O or 1/I, so codes are easy to read out loud.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(8)].map((b) => alphabet[b % alphabet.length]).join('');
}

function membershipUpdate(groupId: string, kind: Kind, add: boolean) {
  const op = add ? FieldValue.arrayUnion(groupId) : FieldValue.arrayRemove(groupId);
  return kind === 'family' ? { groupIds: op, familyIds: op } : { groupIds: op };
}

export const createGroup = onCall(async (req) => {
  const uid = uidOf(req);
  const kind = req.data?.kind as Kind;
  if (kind !== 'crew' && kind !== 'family') throw new HttpsError('invalid-argument', 'kind must be crew or family.');
  const name = String(req.data?.name ?? '').trim().slice(0, 60) || (kind === 'family' ? 'My family' : 'My crew');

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
      kind,
      name,
      inviteCode: code,
      createdBy: uid,
      memberIds: [uid],
      // Starting a family is the creator's consent to share with whoever joins it.
      consented: kind === 'family' ? [uid] : [],
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(db.collection('users').doc(uid), membershipUpdate(ref.id, kind, true), { merge: true });
  });
  return { groupId: ref.id };
});

export const joinGroup = onCall(async (req) => {
  const uid = uidOf(req);
  const code = String(req.data?.code ?? '').trim().toUpperCase();
  const consent = req.data?.consent === true;
  if (code.length < 4) throw new HttpsError('invalid-argument', 'Enter the invite code.');

  const found = await db.collection('groups').where('inviteCode', '==', code).limit(1).get();
  if (found.empty) throw new HttpsError('not-found', 'No group found for that code.');
  const ref = found.docs[0].ref;

  await db.runTransaction(async (tx) => {
    const g = await tx.get(ref);
    const kind = g.get('kind') as Kind;
    if (kind === 'family' && !consent) {
      throw new HttpsError(
        'failed-precondition',
        'Joining a family shares all your workouts with its members. Confirm that to join.',
      );
    }
    tx.update(ref, {
      memberIds: FieldValue.arrayUnion(uid),
      ...(kind === 'family' ? { consented: FieldValue.arrayUnion(uid) } : {}),
    });
    tx.set(db.collection('users').doc(uid), membershipUpdate(ref.id, kind, true), { merge: true });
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
    tx.set(db.collection('users').doc(uid), membershipUpdate(groupId, g.get('kind') as Kind, false), { merge: true });
  });
  return { ok: true };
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

    const client = claudeClient();
    try {
      const response = await client.beta.messages.parse({
        model: PLAN_MODEL,
        max_tokens: 16000,
        // If the model declines, the API retries on a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: betaZodOutputFormat(PlanSchema) },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildPrompt(answers) }],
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
                .filter((c) => c.minutes > 0 && c.minutes <= 120)
                .slice(0, 3)
                .map((c) => ({ ...c, name: c.name.slice(0, 60), cue: c.cue.slice(0, 200) })),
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
