import { isIP } from 'node:net';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';

/**
 * Every provider is reached through its OpenAI-compatible chat endpoint, so one code path
 * serves all of them. "openai-compatible" takes any https base URL (OpenRouter, Together,
 * a self-hosted gateway...).
 */
export const PROVIDER_IDS = [
  'deepseek',
  'sarvam',
  'openai',
  'anthropic',
  'openai-compatible',
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const PROVIDERS: Record<
  ProviderId,
  { name: string; baseUrl?: string; models: string[]; keyPrefix?: string }
> = {
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyPrefix: 'sk-',
  },
  sarvam: { name: 'Sarvam', baseUrl: 'https://api.sarvam.ai/v2', models: [] },
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5-mini', 'gpt-5'],
    keyPrefix: 'sk-',
  },
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
    keyPrefix: 'sk-ant-',
  },
  'openai-compatible': { name: 'OpenAI-compatible', models: [] },
};

export function buildModel(p: {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}): LanguageModel {
  return createOpenAICompatible({
    name: p.provider,
    baseURL: p.baseUrl.replace(/\/+$/, ''),
    apiKey: p.apiKey,
    // Sarvam also accepts its own subscription header.
    headers:
      p.provider === 'sarvam'
        ? { 'api-subscription-key': p.apiKey }
        : undefined,
  })(p.model);
}

const PRIVATE_V4 = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

/**
 * The server calls a user-supplied base URL, so it must not be pointed at the server's own
 * network: https only, no localhost, no private or link-local IP literals.
 * (DNS that resolves a public name to a private address is not caught here.)
 */
export function assertPublicHttpsUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Base URL is not a valid URL');
  }
  if (url.protocol !== 'https:') throw new Error('Base URL must use https');
  if (url.username || url.password)
    throw new Error('Base URL must not contain credentials');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Base URL must be a public host');
  }
  const ip = isIP(host);
  if (ip === 4 && PRIVATE_V4.some((r) => r.test(host)))
    throw new Error('Base URL must be a public host');
  if (
    ip === 6 &&
    (host === '::1' ||
      host === '::' ||
      /^f[cd]/.test(host) ||
      /^fe[89ab]/.test(host) ||
      host.startsWith('::ffff:'))
  ) {
    throw new Error('Base URL must be a public host');
  }
  return url.toString().replace(/\/+$/, '');
}
