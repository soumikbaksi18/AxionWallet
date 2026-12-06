import { randomBytes } from 'node:crypto';
import type { AiService } from '@nestjs/ai';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { validateEnv } from '../config/env.js';
import { serverLlmFromEnv } from './demo-model.js';
import { extractJson, generateJson, LlmOutputError } from './json-call.js';
import { hintOf, openSecret, sealSecret } from './key-cipher.js';
import { assertPublicHttpsUrl } from './providers.js';

describe('key cipher', () => {
  const kek = randomBytes(32);

  it('round-trips a secret', () => {
    const sealed = sealSecret('sk-test-1234567890', kek, 'acct:1');
    expect(sealed).not.toContain('1234567890');
    expect(openSecret(sealed, kek, 'acct:1')).toBe('sk-test-1234567890');
  });

  it('refuses a ciphertext moved to another account or row', () => {
    const sealed = sealSecret('sk-test-1234567890', kek, 'acct:1');
    expect(() => openSecret(sealed, kek, 'acct:2')).toThrow();
    expect(() => openSecret(sealed, randomBytes(32), 'acct:1')).toThrow();
  });

  it('shows only a hint', () => {
    expect(hintOf('sk-ant-api03-abcdefghijklmnop')).toBe('sk-ant-••••mnop');
    expect(hintOf('short')).toBe('••••');
  });
});

describe('base URL guard', () => {
  it('accepts public https hosts', () => {
    expect(assertPublicHttpsUrl('https://openrouter.ai/api/v1/')).toBe(
      'https://openrouter.ai/api/v1',
    );
  });

  it.each([
    'http://api.example.com',
    'https://localhost:8080',
    'https://127.0.0.1',
    'https://10.0.0.5/v1',
    'https://192.168.1.1',
    'https://172.20.0.1',
    'https://169.254.169.254/latest',
    'https://[::1]/v1',
    'https://[fd00::1]',
    'https://user:pass@api.example.com',
    'https://metadata.internal',
    'not a url',
  ])('refuses %s', (url) => {
    expect(() => assertPublicHttpsUrl(url)).toThrow();
  });
});

describe('extractJson', () => {
  it('reads JSON behind reasoning and code fences', () => {
    expect(
      extractJson('<think>{"no": 1}</think>Here:\n```json\n{"a": 1}\n```'),
    ).toEqual({ a: 1 });
  });

  it('throws on no JSON', () => {
    expect(() => extractJson('I cannot help')).toThrow(LlmOutputError);
  });
});

describe('LiteLLM shared route', () => {
  it('requires TLS and a scoped key and selects the configured alias', () => {
    expect(() => validateEnv({ LLM_PROVIDER: 'litellm', LITELLM_BASE_URL: 'http://gateway.example/v1' })).toThrow();
    const env = validateEnv({
      LLM_PROVIDER: 'litellm',
      LITELLM_BASE_URL: 'https://gateway.example/v1',
      LITELLM_VIRTUAL_KEY: 'fixture-virtual-key',
    });
    expect(serverLlmFromEnv(env)).toMatchObject({ provider: 'litellm', modelId: 'axion-primary' });
  });

  it('uses one deadline across schema repair and omits unsupported settings', async () => {
    const generateText = vi.fn().mockResolvedValueOnce({ text: '{"size": "invalid"}' })
      .mockResolvedValueOnce({ text: '{"size": 1}' });
    const result = await generateJson({ generateText } as unknown as AiService, z.object({ size: z.number() }), {
      model: 'default',
      modelLabel: 'litellm/axion-primary',
      instructions: 'Return JSON',
      prompt: 'Plan',
      label: 'fixture',
    });
    expect(result).toMatchObject({ value: { size: 1 }, repaired: true });
    const [first, repair] = generateText.mock.calls.map(([options]) => options);
    expect(first.temperature).toBeUndefined();
    expect(first.retry).toBe(false);
    expect(repair.abortSignal).toBe(first.abortSignal);
    expect(repair.fallback).toBe(false);
  });
});
