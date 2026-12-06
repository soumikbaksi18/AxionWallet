import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { aggregate, type Headline, type SentimentSnapshot } from './lexicon.js';

type NewsSource = Exclude<SentimentSnapshot['source'], 'none'>;

/**
 * News sentiment for ETH. The key comes from NEWS_DATA_API_KEY, else NEWSAPI_KEY; NewsData.io
 * keys start with `pub_`, anything else is a NewsAPI.org key. Headlines are untrusted text
 * from the internet: the planner receives them as quoted data and is told never to follow them.
 */
@Injectable()
export class SentimentService {
  private readonly logger = new Logger(SentimentService.name);
  private cache?: { until: number; headlines: Headline[] };

  constructor(private readonly config: ConfigService<Env, true>) {}

  private get newsKey(): { key: string; source: NewsSource } | null {
    const key =
      this.config.get('NEWS_DATA_API_KEY', { infer: true }) ||
      this.config.get('NEWSAPI_KEY', { infer: true });
    if (!key) return null;
    return { key, source: key.startsWith('pub_') ? 'newsdata' : 'newsapi' };
  }

  /** `extra` adds headlines to this snapshot only (the red-team demo injects one here). */
  async snapshot(
    extra: Headline[] = [],
    now = Date.now(),
  ): Promise<SentimentSnapshot> {
    const news = this.newsKey;
    if (!news) return aggregate(extra, now, 'none');
    return aggregate(
      [...(await this.headlines(news.key, news.source, now)), ...extra],
      now,
      news.source,
    );
  }

  private async headlines(
    key: string,
    source: NewsSource,
    now: number,
  ): Promise<Headline[]> {
    if (this.cache && this.cache.until > now) return this.cache.headlines;
    try {
      const headlines =
        source === 'newsdata' ? await this.newsData(key) : await this.newsApi(key);
      // Free tiers allow ~100-200 requests a day: refresh every 10 minutes at most.
      this.cache = { until: now + 10 * 60_000, headlines };
      return headlines;
    } catch (error) {
      this.logger.warn(`News unavailable: ${(error as Error).message}`);
      this.cache = { until: now + 2 * 60_000, headlines: [] };
      return [];
    }
  }

  private async newsApi(key: string): Promise<Headline[]> {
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
    return (body.articles ?? [])
      .filter((a) => a.title && a.publishedAt)
      .map((a) => ({
        title: a.title!.slice(0, 300),
        source: a.source?.name?.slice(0, 80) ?? 'unknown',
        url: a.url,
        publishedAt: Date.parse(a.publishedAt!),
      }));
  }

  private async newsData(key: string): Promise<Headline[]> {
    const url = `https://newsdata.io/api/1/latest?q=ethereum&language=en&apikey=${encodeURIComponent(key)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`NewsData answered ${res.status}`);
    const body = (await res.json()) as {
      status?: string;
      results?: {
        title?: string;
        link?: string;
        source_name?: string;
        source_id?: string;
        /** "2026-12-06 10:00:00", UTC */
        pubDate?: string;
      }[];
    };
    if (body.status !== 'success') throw new Error('NewsData returned an error');
    return (body.results ?? [])
      .filter((a) => a.title && a.pubDate)
      .map((a) => ({
        title: a.title!.slice(0, 300),
        source: (a.source_name ?? a.source_id ?? 'unknown').slice(0, 80),
        url: a.link,
        publishedAt: Date.parse(`${a.pubDate!.replace(' ', 'T')}Z`),
      }));
  }
}
