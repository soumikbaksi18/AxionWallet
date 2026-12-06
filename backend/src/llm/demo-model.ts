import type { LanguageModel } from 'ai';
import type { Env } from '../config/env.js';
import { buildModel, PROVIDERS } from './providers.js';

/** The server's model as configured at startup: its label, or null when no key is set. */
export const DEMO_MODEL = Symbol('DEMO_MODEL');
export type DemoModel = { label: string } | null;

const DEFAULT_MODEL: Record<Env['LLM_PROVIDER'], string> = {
  deepseek: 'deepseek-chat',
  sarvam: 'sarvam-m',
  openai: 'gpt-5-mini',
  anthropic: 'claude-haiku-5-5',
};

/** The server's own model, from LLM_PROVIDER and that provider's key. Null when no key is set. */
export function demoModelFromEnv(
  env: Pick<
    Env,
    | 'LLM_PROVIDER'
    | 'LLM_MODEL'
    | 'DEEPSEEK_API_KEY'
    | 'DEEPSEEK_BASE_URL'
    | 'SARVAM_API_KEY'
    | 'SARVAM_BASE_URL'
    | 'OPENAI_API_KEY'
    | 'ANTHROPIC_API_KEY'
  >,
): {
  model: LanguageModel;
  label: string;
} | null {
  const provider = env.LLM_PROVIDER;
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
  const modelId = env.LLM_MODEL ?? DEFAULT_MODEL[provider];
  return {
    model: buildModel({ provider, baseUrl, apiKey, model: modelId }),
    label: `${provider}/${modelId}`,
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
  ] as const;
  return Object.fromEntries(keys.map((k) => [k, config.get(k)])) as Parameters<
    typeof demoModelFromEnv
  >[0];
}
