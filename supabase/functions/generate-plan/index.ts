// Supabase Edge Function: builds a beginner's weekly plan with Claude.
// Deploy:   supabase functions deploy generate-plan
// Secret:   supabase secrets set ANTHROPIC_API_KEY=...
// The app sends the onboarding answers; this returns a WeeklyPlan JSON object.
// Requests must carry the signed-in user's JWT (Supabase verifies it by default).

import Anthropic from 'npm:@anthropic-ai/sdk@^1.14';
import { betaZodOutputFormat } from 'npm:@anthropic-ai/sdk@^1.14/helpers/beta/zod';
import { z } from 'npm:zod@^4';

import { buildPrompt, SYSTEM_PROMPT } from './prompt.ts';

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
    }),
  ),
});

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const MODEL = Deno.env.get('VALERE_PLAN_MODEL') ?? 'claude-opus-5-5';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors });

  let body: { answers?: unknown; weekStart?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Body must be JSON' }, 400);
  }
  if (!body.answers || typeof body.answers !== 'object') return json({ error: 'answers is required' }, 400);

  try {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // If the model declines, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(PlanSchema) },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildPrompt(body.answers) }],
    });

    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      // The app falls back to its built-in rule-based plan.
      return json({ error: 'No plan produced', stop_reason: response.stop_reason }, 502);
    }

    const plan = response.parsed_output;
    return json({
      plan: {
        weekStart: body.weekStart ?? null,
        source: 'ai',
        rationale: plan.rationale,
        days: plan.days
          .filter((d) => d.dayOfWeek >= 0 && d.dayOfWeek <= 6)
          .map((d) => ({ id: `day-${d.dayOfWeek}`, ...d })),
      },
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return json({ error: 'Busy, try again shortly' }, 429);
    if (err instanceof Anthropic.APIError) return json({ error: `Plan service error ${err.status}` }, 502);
    return json({ error: 'Unexpected error' }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}
