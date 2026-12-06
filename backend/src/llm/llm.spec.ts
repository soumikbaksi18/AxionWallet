import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { AiModule, AiService } from '@nestjs/ai';
import { FakeModel } from '@nestjs/ai/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  extractJson,
  generateJson,
  LlmOutputError,
  REASONING_HEADROOM_TOKENS,
} from './json-call.js';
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

describe('generateJson', () => {
  const schema = z.object({ a: z.number() });

  async function aiWith(model: FakeModel): Promise<AiService> {
    const mod = await Test.createTestingModule({
      imports: [
        AiModule.forRoot({
          models: { default: model },
          defaults: { retry: false },
        }),
      ],
    }).compile();
    return mod.get(AiService);
  }

  it('leaves a reasoning model room to think before it answers', async () => {
    const model = new FakeModel(['{"a": 1}']);
    const ai = await aiWith(model);
    const out = await generateJson(ai, schema, {
      model: 'default',
      instructions: 'i',
      prompt: 'p',
      label: 't',
      maxOutputTokens: 300,
    });
    expect(out.value).toEqual({ a: 1 });
    expect(model.calls[0].options.maxOutputTokens).toBe(
      300 + REASONING_HEADROOM_TOKENS,
    );
  });

  it('says when the model ran out of tokens before answering', async () => {
    const cut = { text: '', finishReason: 'length' as const };
    const ai = await aiWith(new FakeModel([cut, cut]));
    await expect(
      generateJson(ai, schema, {
        model: 'default',
        instructions: 'i',
        prompt: 'p',
        label: 't',
      }),
    ).rejects.toThrow(/whole output limit/);
  });
});
