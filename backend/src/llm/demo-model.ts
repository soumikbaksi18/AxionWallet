import type { LanguageModel } from 'ai';
import type { Env } from '../config/env.js';
import { buildModel, PROVIDERS } from './providers.js';

/** The server's model as configured at startup: its label, or null when no key is set. */
export const DEMO_MODEL = Symbol('DEMO_MODEL');
export type DemoModel = { label: string } | null;

const DEFAULT_MODEL: Record<Env['LLM_PROVIDER'], string> = {
  deepseek: 'deepseek-chat',
  sarvam: 'sarvam-105b',
  openai: 'gpt-5-mini',
  anthropic: 'claude-haiku-5-5',
  litellm: 'axion-primary',
};

type ServerLlmEnv = Pick<
  Env,
  | 'LLM_PROVIDER'
  | 'LLM_MODEL'
  | 'DEEPSEEK_API_KEY'
  | 'DEEPSEEK_BASE_URL'
  | 'SARVAM_API_KEY'
  | 'SARVAM_BASE_URL'
  | 'OPENAI_API_KEY'
  | 'ANTHROPIC_API_KEY'
  | 'LITELLM_BASE_URL'
  | 'LITELLM_VIRTUAL_KEY'
>;

/** The server's provider, endpoint, key and default model id. Null when no key is set. */
export type ServerLlm = {
  provider: Env['LLM_PROVIDER'];
  baseUrl: string;
  apiKey: string;
  modelId: string;
};

export function serverLlmFromEnv(env: ServerLlmEnv): ServerLlm | null {
  const provider = env.LLM_PROVIDER;
  if (provider === 'litellm') {
    if (!env.LITELLM_BASE_URL || !env.LITELLM_VIRTUAL_KEY) return null;
    return { provider, baseUrl: env.LITELLM_BASE_URL, apiKey: env.LITELLM_VIRTUAL_KEY, modelId: env.LLM_MODEL ?? DEFAULT_MODEL.litellm };
  }
  const apiKey = {
    deepseek: env.DEEPSEEK_API_KEY,
    sarvam: env.SARVAM_API_KEY,
    openai: env.OPENAI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
  }[provider];
  if (!apiKey) return null;
  const baseUrl =
    provider === 'deepseek'
      ? env.DEEPSEEK_BASE_URL
      : provider === 'sarvam'
        ? env.SARVAM_BASE_URL
        : PROVIDERS[provider].baseUrl!;
  return {
    provider,
    baseUrl,
    apiKey,
    modelId: env.LLM_MODEL ?? DEFAULT_MODEL[provider],
  };
}

/** The server's own model, from LLM_PROVIDER and that provider's key. Null when no key is set. */
export function demoModelFromEnv(env: ServerLlmEnv): {
  model: LanguageModel;
  label: string;
} | null {
  const s = serverLlmFromEnv(env);
  if (!s) return null;
  return {
    model: buildModel({ ...s, model: s.modelId }),
    label: `${s.provider}/${s.modelId}`,
  };
}

type ConfigReader = { get(key: string): unknown };

/** The LLM settings demoModelFromEnv needs, read from ConfigService. */
export function llmEnv(
  config: ConfigReader,
): Parameters<typeof demoModelFromEnv>[0] {
  const keys = [
    'LLM_PROVIDER',
    'LLM_MODEL',
    'DEEPSEEK_API_KEY',
    'DEEPSEEK_BASE_URL',
    'SARVAM_API_KEY',
    'SARVAM_BASE_URL',
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'LITELLM_BASE_URL',
    'LITELLM_VIRTUAL_KEY',
  ] as const;
  return Object.fromEntries(keys.map((k) => [k, config.get(k)])) as Parameters<
    typeof demoModelFromEnv
  >[0];
}
