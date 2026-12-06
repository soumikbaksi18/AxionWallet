import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LanguageModel } from 'ai';
import { llmEnv, serverLlmFromEnv, type ServerLlm } from './demo-model.js';
import { buildModel, PROVIDERS } from './providers.js';

/** One model the server's provider offers, as the agent setup screen shows it. */
export type ServerModelInfo = {
  id: string;
  name: string;
  ownedBy: string | null;
  contextLength: number | null;
  vision: boolean;
  reasoning: boolean;
  beta: boolean;
  /** False when the server's key cannot call it (beta access not granted). */
  usable: boolean;
};

/** Providers whose OpenAI-compatible `/models` lists chat models worth offering. */
const LISTS_MODELS = new Set(['sarvam', 'deepseek']);
const FRESH_MS = 10 * 60_000;
const RETRY_MS = 60_000;

type RemoteModel = {
  id?: unknown;
  display_name?: unknown;
  owned_by?: unknown;
  type?: unknown;
  context_length?: unknown;
  supports_image_input?: unknown;
  reasoning?: { efforts?: unknown } | null;
  beta?: unknown;
  access?: unknown;
  whitelisted?: unknown;
};

/**
 * The chat models the server's own key can call, read from the provider's model list and
 * cached. Agents on the server's quota pick one of these; the default is LLM_MODEL.
 */
@Injectable()
export class ServerModels {
  private readonly logger = new Logger(ServerModels.name);
  private readonly server: ServerLlm | null;
  private readonly built = new Map<string, LanguageModel>();
  private cache: { at: number; ttl: number; models: ServerModelInfo[] } | null =
    null;
  private inflight: Promise<ServerModelInfo[]> | null = null;

  constructor(config: ConfigService) {
    this.server = serverLlmFromEnv(llmEnv(config));
  }

  get defaultId(): string | null {
    return this.server?.modelId ?? null;
  }

  label(id: string): string {
    return `${this.server?.provider ?? 'server'}/${id}`;
  }

  async list(now = Date.now()): Promise<ServerModelInfo[]> {
    if (!this.server) return [];
    if (this.cache && now - this.cache.at < this.cache.ttl)
      return this.cache.models;
    this.inflight ??= this.fetchList(this.server).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  async isUsable(id: string): Promise<boolean> {
    if (id === this.defaultId) return true;
    if (this.server?.provider === 'litellm') return false;
    return (await this.list()).some((m) => m.id === id && m.usable);
  }

  /** A callable model on the server's key. Check isUsable first. */
  model(id: string): LanguageModel {
    const s = this.server;
    if (!s) throw new Error('The server has no model configured');
    let m = this.built.get(id);
    if (!m) {
      m = buildModel({ ...s, model: id });
      this.built.set(id, m);
    }
    return m;
  }

  private async fetchList(s: ServerLlm): Promise<ServerModelInfo[]> {
    let models: ServerModelInfo[];
    let ttl = FRESH_MS;
    try {
      models = LISTS_MODELS.has(s.provider)
        ? await this.remote(s)
        : s.provider === 'litellm'
          ? []
          : PROVIDERS[s.provider].models.map((id) => basic(id));
    } catch (e) {
      this.logger.warn(
        `Could not list ${s.provider} models: ${(e as Error).message}`,
      );
      models = [];
      ttl = RETRY_MS;
    }
    // The configured model is always offered, first.
    const rest = models.filter((m) => m.id !== s.modelId);
    const current = models.find((m) => m.id === s.modelId) ?? basic(s.modelId);
    const result = [{ ...current, usable: true }, ...rest];
    this.cache = { at: Date.now(), ttl, models: result };
    return result;
  }

  private async remote(s: ServerLlm): Promise<ServerModelInfo[]> {
    const res = await fetch(`${s.baseUrl.replace(/\/+$/, '')}/models`, {
      headers: {
        authorization: `Bearer ${s.apiKey}`,
        ...(s.provider === 'sarvam'
          ? { 'api-subscription-key': s.apiKey }
          : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { data?: RemoteModel[] };
    return (body.data ?? [])
      .filter(
        (m): m is RemoteModel & { id: string } =>
          typeof m.id === 'string' &&
          // Decision and embedding models cannot write a plan.
          (m.type === undefined || m.type === 'chat'),
      )
      .map((m) => ({
        id: m.id,
        name: typeof m.display_name === 'string' ? m.display_name : m.id,
        ownedBy: typeof m.owned_by === 'string' ? m.owned_by : null,
        contextLength:
          typeof m.context_length === 'number' ? m.context_length : null,
        vision: m.supports_image_input === true,
        reasoning:
          Array.isArray(m.reasoning?.efforts) &&
          m.reasoning.efforts.length > 0,
        beta: m.beta === true,
        usable: m.whitelisted !== false && m.access !== 'provisioned',
      }));
  }
}

function basic(id: string): ServerModelInfo {
  return {
    id,
    name: id,
    ownedBy: null,
    contextLength: null,
    vision: false,
    reasoning: false,
    beta: false,
    usable: true,
  };
}
