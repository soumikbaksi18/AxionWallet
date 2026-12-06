import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

/** The traded pair as the agent page's header shows it. */
export type PairQuote = {
  /** e.g. ETH/USDC */
  pair: string;
  /** Exchange-qualified ticker for the TradingView chart, e.g. BINANCE:ETHUSDC */
  tvSymbol: string;
  price: number;
  change24hPct: number;
  high24h: number | null;
  low24h: number | null;
  volume24hUsd: number | null;
  source: 'binance' | 'twelvedata';
  at: number;
};

export type TapeItem = { symbol: string; priceUsd: number; change24hPct: number };

/** Coins on the ticker tape, in order. */
const TAPE = ['BTC', 'ETH', 'BNB', 'SOL', 'LINK', 'UNI', 'POL', 'SUI', 'TON', 'ARB', 'AAVE'];
/** CoinMarketCap's free plan has 10k credits a month; one call every 5 minutes uses ~8.6k. */
const TAPE_FRESH_MS = 5 * 60_000;
const PAIR_FRESH_MS = 5_000;

/**
 * Market context for the agent page: the traded pair's price and 24h change (Binance's public
 * 24h ticker, Twelve Data if that fails) and a ticker tape of major coins (CoinMarketCap).
 * The agent's own signals and on-chain minimums do not come from here.
 */
@Injectable()
export class MarketDataService {
  private readonly logger = new Logger(MarketDataService.name);
  private pairCache?: PairQuote;
  private tapeCache?: { at: number; ttl: number; items: TapeItem[] };
  private tapeInflight?: Promise<TapeItem[]>;

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** ETHUSDC → base ETH, quote USDC. */
  get pairParts(): { base: string; quote: string; symbol: string } {
    const symbol = this.config.get('MARKET_SYMBOL', { infer: true });
    const quote =
      ['USDC', 'USDT', 'FDUSD', 'BUSD', 'USD'].find((q) => symbol.endsWith(q)) ??
      'USDC';
    return { base: symbol.slice(0, -quote.length), quote, symbol };
  }

  async pair(now = Date.now()): Promise<PairQuote> {
    if (this.pairCache && now - this.pairCache.at < PAIR_FRESH_MS)
      return this.pairCache;
    const { base, quote, symbol } = this.pairParts;
    const common = {
      pair: `${base}/${quote}`,
      tvSymbol: `BINANCE:${symbol}`,
      at: now,
    };
    try {
      const t = await getJson<{
        lastPrice: string;
        priceChangePercent: string;
        highPrice: string;
        lowPrice: string;
        quoteVolume: string;
      }>(
        `${this.config.get('MARKET_API_URL', { infer: true })}/api/v3/ticker/24hr?symbol=${symbol}`,
      );
      this.pairCache = {
        ...common,
        price: +t.lastPrice,
        change24hPct: round(+t.priceChangePercent),
        high24h: +t.highPrice,
        low24h: +t.lowPrice,
        volume24hUsd: Math.round(+t.quoteVolume),
        source: 'binance',
      };
    } catch (e) {
      const key = this.config.get('TWELVE_DATA_API_KEY', { infer: true });
      if (!key) throw e;
      this.logger.warn(`Exchange ticker failed, using Twelve Data: ${(e as Error).message}`);
      const q = await getJson<{
        close?: string;
        percent_change?: string;
        high?: string;
        low?: string;
        status?: string;
        message?: string;
      }>(
        `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(`${base}/USD`)}&apikey=${encodeURIComponent(key)}`,
      );
      if (q.status === 'error' || !q.close)
        throw new Error(`Twelve Data: ${q.message ?? 'no quote'}`);
      this.pairCache = {
        ...common,
        price: +q.close,
        change24hPct: round(+(q.percent_change ?? 0)),
        high24h: q.high ? +q.high : null,
        low24h: q.low ? +q.low : null,
        volume24hUsd: null,
        source: 'twelvedata',
      };
    }
    return this.pairCache;
  }

  /** The ticker tape, or [] without a CoinMarketCap key. */
  async tape(now = Date.now()): Promise<TapeItem[]> {
    const key = this.config.get('CMC_API_KEY', { infer: true });
    if (!key) return [];
    if (this.tapeCache && now - this.tapeCache.at < this.tapeCache.ttl)
      return this.tapeCache.items;
    this.tapeInflight ??= this.fetchTape(key).finally(() => {
      this.tapeInflight = undefined;
    });
    return this.tapeInflight;
  }

  private async fetchTape(key: string): Promise<TapeItem[]> {
    try {
      const body = await getJson<{
        status?: { error_code?: number; error_message?: string | null };
        data?: Record<
          string,
          { quote?: { USD?: { price?: number; percent_change_24h?: number } } }
        >;
      }>(
        `https://pro-api.coinmarketcap.com/v1/cryptocurrency/quotes/latest?symbol=${TAPE.join(',')}&convert=USD`,
        { 'X-CMC_PRO_API_KEY': key },
      );
      if (body.status?.error_code)
        throw new Error(body.status.error_message ?? `code ${body.status.error_code}`);
      const items = TAPE.flatMap((symbol) => {
        const usd = body.data?.[symbol]?.quote?.USD;
        return usd?.price
          ? [{ symbol, priceUsd: usd.price, change24hPct: round(usd.percent_change_24h ?? 0) }]
          : [];
      });
      this.tapeCache = { at: Date.now(), ttl: TAPE_FRESH_MS, items };
      return items;
    } catch (e) {
      this.logger.warn(`Ticker tape unavailable: ${(e as Error).message}`);
      // Keep showing the last good tape; try again in a minute.
      const items = this.tapeCache?.items ?? [];
      this.tapeCache = { at: Date.now(), ttl: 60_000, items };
      return items;
    }
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

async function getJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}
