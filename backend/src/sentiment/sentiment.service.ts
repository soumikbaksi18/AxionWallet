import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { aggregate, type Headline, type SentimentSnapshot } from './lexicon.js';

/**
 * News sentiment for ETH from NewsAPI (optional key). Headlines are untrusted text from the
 * internet: the planner receives them as quoted data and is told never to follow them.
 */
@Injectable()
export class SentimentService {
  private readonly logger = new Logger(SentimentService.name);
  private cache?: { until: number; headlines: Headline[] };

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** `extra` adds headlines to this snapshot only (the red-team demo injects one here). */
  async snapshot(
    extra: Headline[] = [],
    now = Date.now(),
  ): Promise<SentimentSnapshot> {
    const key = this.config.get('NEWSAPI_KEY', { infer: true });
    if (!key) return aggregate(extra, now, 'none');
    return aggregate(
      [...(await this.headlines(key, now)), ...extra],
      now,
      'newsapi',
    );
  }

  private async headlines(key: string, now: number): Promise<Headline[]> {
    if (this.cache && this.cache.until > now) return this.cache.headlines;
    try {
      const url =
        'https://newsapi.org/v2/everything?q=(ethereum%20OR%20ether%20OR%20ETH)%20AND%20(crypto%20OR%20price)&language=en&sortBy=publishedAt&pageSize=40';
      const res = await fetch(url, {
        headers: { 'X-Api-Key': key },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`NewsAPI answered ${res.status}`);
      const body = (await res.json()) as {
        articles?: {
          title?: string;
          source?: { name?: string };
          url?: string;
          publishedAt?: string;
        }[];
      };
      const headlines = (body.articles ?? [])
        .filter((a) => a.title && a.publishedAt)
        .map((a) => ({
          title: a.title!.slice(0, 300),
          source: a.source?.name?.slice(0, 80) ?? 'unknown',
          url: a.url,
          publishedAt: Date.parse(a.publishedAt!),
        }));
      this.cache = { until: now + 10 * 60_000, headlines };
      return headlines;
    } catch (error) {
      this.logger.warn(`News unavailable: ${(error as Error).message}`);
      this.cache = { until: now + 2 * 60_000, headlines: [] };
      return [];
    }
  }
}
