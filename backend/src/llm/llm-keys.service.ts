import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AiService } from '@nestjs/ai';
import { SECRETS, type Secrets } from '../config/secrets.js';
import { LlmKeysRepository, type LlmKeyRow } from './llm-keys.repository.js';
import { hintOf, openSecret, sealSecret } from './key-cipher.js';
import {
  assertPublicHttpsUrl,
  buildModel,
  PROVIDERS,
  type ProviderId,
} from './providers.js';

export type LlmKeyView = {
  id: string;
  provider: string;
  label: string;
  model: string;
  baseUrl: string;
  hint: string;
  lastCheckedAt: number | null;
  createdAt: number;
};

export type NewLlmKey = {
  provider: ProviderId;
  model: string;
  apiKey: string;
  label?: string;
  baseUrl?: string;
};

const view = (r: LlmKeyRow): LlmKeyView => ({
  id: r.id,
  provider: r.provider,
  label: r.label,
  model: r.model,
  baseUrl: r.baseUrl,
  hint: r.hint,
  lastCheckedAt: r.lastCheckedAt,
  createdAt: r.createdAt.getTime(),
});

/** A provider's error, without anything that could echo the key back. */
function describe(error: unknown): string {
  const e = error as {
    statusCode?: number;
    message?: string;
    cause?: { statusCode?: number };
  };
  const status = e.statusCode ?? e.cause?.statusCode;
  const message = (e.message ?? 'unknown error')
    .replace(/(sk|key)[-_A-Za-z0-9]{8,}/g, '[redacted]')
    .slice(0, 200);
  return status ? `provider answered ${status}: ${message}` : message;
}

/**
 * Owners' own model keys. A key is checked with one tiny call before it is stored, sealed with
 * AES-256-GCM bound to the account and row, and never returned: the API shows only a hint.
 */
@Injectable()
export class LlmKeysService {
  constructor(
    private readonly keys: LlmKeysRepository,
    private readonly ai: AiService,
    @Inject(SECRETS) private readonly secrets: Secrets,
  ) {}

  async list(account: string): Promise<LlmKeyView[]> {
    return (await this.keys.list(account)).map(view);
  }

  async add(account: string, input: NewLlmKey): Promise<LlmKeyView> {
    const catalog = PROVIDERS[input.provider];
    let baseUrl: string;
    try {
      baseUrl = assertPublicHttpsUrl(
        input.provider === 'openai-compatible'
          ? (input.baseUrl ?? '')
          : catalog.baseUrl!,
      );
    } catch (e) {
      throw new UnprocessableEntityException((e as Error).message);
    }
    const ping = await this.ping({
      provider: input.provider,
      baseUrl,
      apiKey: input.apiKey,
      model: input.model,
    });
    if (!ping.ok)
      throw new UnprocessableEntityException(
        `The key did not work: ${ping.error}`,
      );

    const id = randomUUID();
    const row = await this.keys.insert({
      id,
      account,
      provider: input.provider,
      label: input.label?.trim() || `${catalog.name} ${input.model}`,
      model: input.model,
      baseUrl,
      secret: sealSecret(
        input.apiKey,
        this.secrets.keyEncryptionKey,
        `${account}:${id}`,
      ),
      hint: hintOf(input.apiKey),
      lastCheckedAt: Date.now(),
    });
    return view(row);
  }

  async remove(account: string, id: string): Promise<void> {
    if (!(await this.keys.remove(account, id)))
      throw new NotFoundException('No such key');
  }

  async test(account: string, id: string) {
    const row = await this.keys.find(account, id);
    if (!row) throw new NotFoundException('No such key');
    const result = await this.ping({
      provider: row.provider,
      baseUrl: row.baseUrl,
      apiKey: this.open(row),
      model: row.model,
    });
    if (result.ok) await this.keys.touch(account, id, Date.now());
    return result;
  }

  /** The owner's model for a key id, for the planner and supervisor. */
  async modelFor(account: string, id: string) {
    const row = await this.keys.find(account, id);
    if (!row)
      throw new NotFoundException('The model key this agent uses was removed');
    return {
      model: buildModel({
        provider: row.provider,
        baseUrl: row.baseUrl,
        apiKey: this.open(row),
        model: row.model,
      }),
      label: `${row.provider}/${row.model}`,
    };
  }

  private open(row: LlmKeyRow): string {
    return openSecret(
      row.secret,
      this.secrets.keyEncryptionKey,
      `${row.account}:${row.id}`,
    );
  }

  private async ping(p: {
    provider: string;
    baseUrl: string;
    apiKey: string;
    model: string;
  }) {
    const started = Date.now();
    try {
      await this.ai.generateText({
        model: buildModel(p),
        prompt: 'Reply with the single word OK.',
        maxOutputTokens: 16,
        timeout: '20s',
        retry: false,
        fallback: false,
        label: 'llm-key-check',
      });
      return { ok: true as const, latencyMs: Date.now() - started };
    } catch (e) {
      return {
        ok: false as const,
        latencyMs: Date.now() - started,
        error: describe(e),
      };
    }
  }
}
