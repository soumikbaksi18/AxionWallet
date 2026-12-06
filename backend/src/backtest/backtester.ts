import type { AgentConfig } from '../agents/agent.types.js';
import {
  BARS_PER_YEAR,
  type Candle,
  type Timeframe,
} from '../market/candles.js';
import { sizeEntry } from '../risk/risk.js';
import { MIN_REGIME_BARS, regimeOf } from '../strategy/regime.js';
import { atr } from '../strategy/indicators.js';

export type BacktestOptions = {
  timeframe: Timeframe;
  /** Per side: pool fee plus expected slippage. Default 35 bps (0.30% pool + 0.05%). */
  costBps?: number;
  /** Exit when the price falls this many ATRs below entry. */
  stopAtr?: number;
  /** Exit when the price rises this many ATRs above entry. */
  takeProfitAtr?: number;
  /** First evaluation bar; earlier bars can warm indicators and generate its signal. */
  firstFill?: number;
  /** The same entry size and risk budget inputs used by live trading. */
  wallet?: { config: AgentConfig; sizeFraction: number };
};

export type BacktestTrade = {
  entryT: number;
  exitT: number;
  entry: number;
  exit: number;
  returnPct: number;
  reason: 'signal' | 'stop' | 'take-profit' | 'end';
};

export type BacktestResult = {
  bars: number;
  from: number;
  to: number;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  maxDrawdownPct: number;
  sharpe: number;
  trades: number;
  winRatePct: number;
  exposurePct: number;
  turnoverPct?: number;
  modeledCostsUsd?: number;
  skippedEntries?: number;
  /** Up to 200 points of [time, equity], equity starting at 1. */
  equity: [number, number][];
  /** The last 50 trades. */
  recentTrades: BacktestTrade[];
};

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Replays desired positions over the bars. A position decided at the close of bar i fills at
 * the open of bar i+1. Stops and take-profits are checked inside each later bar (stop first
 * when both are touched); after one fires, the trader waits for the signal to go flat before
 * buying again. Costs are charged on every entry and exit.
 */
export function backtest(
  candles: Candle[],
  desired: (0 | 1)[],
  opts: BacktestOptions,
): BacktestResult {
  if (candles.length < 2 || desired.length !== candles.length)
    throw new Error('Need matching bars and positions');
  const cost = (opts.costBps ?? 35) / 10_000;
  const a = atr(candles, 14);

  const firstFill = opts.firstFill ?? 1;
  if (
    !Number.isSafeInteger(firstFill) ||
    firstFill < (opts.wallet ? MIN_REGIME_BARS : 1) ||
    firstFill >= candles.length
  )
    throw new Error(
      'First fill must be an evaluation bar after at least one signal bar',
    );
  const initialCash = opts.wallet?.config.allocationUsd ?? 1;
  if (
    !Number.isFinite(initialCash) ||
    initialCash <= 0 ||
    cost < 0 ||
    cost >= 1
  )
    throw new Error('Invalid replay cash or cost');
  let cash = initialCash;
  let peak = initialCash;
  let spentToday = 0;
  let day = -1;
  let hour = -1;
  let actions = 0;
  let turnover = 0;
  let fees = 0;
  let skippedEntries = 0;
  let maxDd = 0;
  let inPos = false;
  let armed = true;
  let entry = 0;
  let entryT = 0;
  let units = 0;
  let stop = -Infinity;
  let take = Infinity;
  let barsIn = 0;
  const trades: BacktestTrade[] = [];
  const curve: number[] = [initialCash];
  const returns: number[] = [];

  const exit = (price: number, t: number, reason: BacktestTrade['reason']) => {
    const gross = units * price;
    cash += gross * (1 - cost);
    fees += gross * cost;
    turnover += gross;
    actions++;
    trades.push({
      entryT,
      exitT: t,
      entry,
      exit: price,
      returnPct: r2((price / entry - 1) * 100),
      reason,
    });
    inPos = false;
    units = 0;
  };

  for (let i = firstFill; i < candles.length; i++) {
    const bar = candles[i];
    const want = desired[i - 1];
    if (!want) armed = true;
    const dayAtFill = Math.floor(bar.t / 86_400_000);
    if (dayAtFill !== day) {
      day = dayAtFill;
      spentToday = 0;
    }
    const hourAtFill = Math.floor(bar.t / 3_600_000);
    if (hourAtFill !== hour) {
      hour = hourAtFill;
      actions = 0;
    }

    if (inPos && !want) exit(bar.o, bar.t, 'signal');
    else if (!inPos && want && armed) {
      const config = opts.wallet?.config;
      const allowed =
        !config ||
        (bar.t < config.expiresAt && actions < config.maxActionsPerHour);
      const entryCash = opts.wallet
        ? sizeEntry({
            ...opts.wallet,
            volAnnualPct: regimeOf(
              candles.slice(Math.max(0, i - 500), i),
              opts.timeframe,
            ).volAnnualPct,
            spentTodayUsd: spentToday,
            deployedUsd: 0,
            cashUsd: cash,
          }).usd
        : cash;
      if (allowed && entryCash >= (opts.wallet ? 1 : Number.MIN_VALUE)) {
        entry = bar.o;
        entryT = bar.t;
        units = opts.wallet
          ? entryCash / (entry * (1 + cost))
          : (entryCash * (1 - cost)) / entry;
        cash -= entryCash;
        spentToday += entryCash;
        fees += entryCash - units * entry;
        turnover += entryCash;
        actions++;
        const atrNow = a[i - 1];
        stop =
          opts.stopAtr && Number.isFinite(atrNow)
            ? entry - opts.stopAtr * atrNow
            : -Infinity;
        take =
          opts.takeProfitAtr && Number.isFinite(atrNow)
            ? entry + opts.takeProfitAtr * atrNow
            : Infinity;
        inPos = true;
      } else {
        skippedEntries++;
      }
    }

    if (inPos) {
      // Set stops late when the position opened before ATR had enough bars.
      const atrPrev = a[i - 1];
      if (stop === -Infinity && opts.stopAtr && Number.isFinite(atrPrev))
        stop = entry - opts.stopAtr * atrPrev;
      if (take === Infinity && opts.takeProfitAtr && Number.isFinite(atrPrev))
        take = entry + opts.takeProfitAtr * atrPrev;
      if (bar.l <= stop) {
        exit(Math.min(bar.o, stop), bar.t, 'stop');
        armed = false;
      } else if (bar.h >= take) {
        exit(Math.max(bar.o, take), bar.t, 'take-profit');
        armed = false;
      }
    }

    const mark = cash + (inPos ? units * bar.c : 0);
    if (inPos) barsIn++;
    returns.push(mark / curve[curve.length - 1] - 1);
    curve.push(mark);
    peak = Math.max(peak, mark);
    maxDd = Math.max(maxDd, (peak - mark) / peak);
  }
  const lastBar = candles[candles.length - 1];
  if (inPos) {
    exit(lastBar.c, lastBar.t, 'end');
    if (opts.wallet) {
      curve[curve.length - 1] = cash;
      returns[returns.length - 1] = cash / curve[curve.length - 2] - 1;
      maxDd = Math.max(maxDd, (peak - cash) / peak);
    }
  }

  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  const sd = Math.sqrt(
    returns.reduce((s, r) => s + (r - mean) ** 2, 0) /
      Math.max(1, returns.length - 1),
  );
  const step = Math.max(1, Math.ceil(curve.length / 200));
  const wins = trades.filter((t) => t.returnPct > 0).length;

  return {
    bars: candles.length - firstFill + 1,
    from: candles[firstFill - 1].t,
    to: lastBar.t,
    totalReturnPct: r2((cash / initialCash - 1) * 100),
    buyHoldReturnPct: r2(
      ((lastBar.c * (1 - cost) ** 2) / candles[firstFill].o - 1) * 100,
    ),
    maxDrawdownPct: r2(maxDd * 100),
    sharpe:
      sd > 0 ? r2((mean / sd) * Math.sqrt(BARS_PER_YEAR[opts.timeframe])) : 0,
    trades: trades.length,
    winRatePct: trades.length ? r2((wins / trades.length) * 100) : 0,
    exposurePct: r2((barsIn / (candles.length - firstFill)) * 100),
    ...(opts.wallet
      ? {
          turnoverPct: r2((turnover / initialCash) * 100),
          modeledCostsUsd: r2(fees),
          skippedEntries,
        }
      : {}),
    equity: curve
      .filter((_, i) => i % step === 0 || i === curve.length - 1)
      .map((e, j, arr) => [
        candles[
          Math.min(
            candles.length - 1,
            j === arr.length - 1
              ? candles.length - 1
              : firstFill - 1 + j * step,
          )
        ].t,
        r2((e / initialCash) * 100) / 100,
      ]),
    recentTrades: trades.slice(-50),
  };
}
