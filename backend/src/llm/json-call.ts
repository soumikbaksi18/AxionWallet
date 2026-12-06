import type { AiModelReference, AiService } from '@nestjs/ai';
import { z } from 'zod';

export class LlmOutputError extends Error {}

/** The first JSON object in a model's answer, without reasoning tags or code fences. */
export function extractJson(text: string): unknown {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start)
    throw new LlmOutputError('The answer contains no JSON object');
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw new LlmOutputError('The answer is not valid JSON');
  }
}

/**
 * Reasoning models (DeepSeek reasoners, the Sarvam-hosted ones, o-series...) count their hidden
 * thinking against the output limit. Their thinking on the planner prompt alone runs past 900
 * tokens, which left no room for the answer: an empty reply that ended on `length`. The
 * caller's `maxOutputTokens` budgets the answer; this much more is allowed for thinking. Only
 * tokens used are billed, and models that do not reason stop as soon as they have answered.
 */
export const REASONING_HEADROOM_TOKENS = 4096;

/** The JSON in an answer; says so when the model ran out of tokens before writing it. */
function answerJson(r: { text: string; finishReason: string }): unknown {
  try {
    return extractJson(r.text);
  } catch (e) {
    if (r.finishReason === 'length')
      throw new LlmOutputError(
        'The model used its whole output limit before finishing the answer',
      );
    throw e;
  }
}

function problems(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
}

/**
 * Asks for JSON matching `schema` and validates it. One repair round: the model sees its
 * answer and what was wrong with it. Works with any chat model, whether or not the provider
 * supports structured output.
 */
export async function generateJson<S extends z.ZodType>(
  ai: AiService,
  schema: S,
  o: {
    model: AiModelReference;
    instructions: string;
    prompt: string;
    label: string;
    maxOutputTokens?: number;
  },
): Promise<{ value: z.infer<S>; repaired: boolean; text: string }> {
  const instructions = `${o.instructions}\n\nAnswer with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(z.toJSONSchema(schema))}`;
  const settings = {
    model: o.model,
    instructions,
    temperature: 0.2,
    maxOutputTokens: (o.maxOutputTokens ?? 900) + REASONING_HEADROOM_TOKENS,
    fallback: false as const,
  };

  const first = await ai.generateText({
    ...settings,
    prompt: o.prompt,
    label: o.label,
  });
  let error: string;
  try {
    const parsed = schema.safeParse(answerJson(first));
    if (parsed.success)
      return { value: parsed.data, repaired: false, text: first.text };
    error = problems(parsed.error);
  } catch (e) {
    error = (e as Error).message;
  }

  const second = await ai.generateText({
    ...settings,
    label: `${o.label}:repair`,
    messages: [
      { role: 'user', content: o.prompt },
      { role: 'assistant', content: first.text.slice(0, 4000) },
      {
        role: 'user',
        content: `That answer was rejected: ${error}. Reply with the corrected JSON object only.`,
      },
    ],
  });
  const parsed = schema.safeParse(answerJson(second));
  if (!parsed.success)
    throw new LlmOutputError(
      `Invalid answer after one repair: ${problems(parsed.error)}`,
    );
  return { value: parsed.data, repaired: true, text: second.text };
}
