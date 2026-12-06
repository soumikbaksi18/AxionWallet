import type { Ledger } from '@axion/shared';
import type { BacktestResult } from '../backtest/backtester.js';
import type { Timeframe } from '../market/candles.js';
import type { Breakers } from '../risk/risk.js';
import type { Regime } from '../strategy/regime.js';
import type { Params, StrategyId } from '../strategy/strategies.js';

/** The owner's limits in dollars. Converted to the on-chain Mandate (USDC units) for every check. */
export type AgentConfig = {
  dailyCapUsd: number;
  allocationUsd: number;
  maxSlippageBps: number;
  /** Epoch ms. */
  expiresAt: number;
  maxActionsPerHour: number;
};

/** Which model drives the agent: the server's demo model, or one of the owner's keys. */
/** `demo` is the server's key; `model` picks one of its models (default: LLM_MODEL). */
export type ModelRef =
  | { kind: 'demo'; model?: string }
  | { kind: 'key'; keyId: string };

export type TradingPlan = {
  strategy: StrategyId;
  params: Params;
  /** Stop-loss distance in ATRs. */
  stopAtr: number;
  /** Take-profit distance in ATRs. */
  takeProfitAtr: number;
  /** Share of the allocation one entry may use, before volatility scaling. */
  sizeFraction: number;
  confidence: number;
  rationale: string;
};

export type StoredPlan = TradingPlan & {
  source: 'llm' | 'fallback';
  model: string;
  adjustments: string[];
  fallbackReason?: string;
  createdAt: number;
  regime: Regime;
  backtest: Omit<BacktestResult, 'recentTrades'>;
  timeframe: Timeframe;
};

/** Ledger with bigints as decimal strings, for JSON columns. */
export type LedgerJson = {
  day: string;
  spentToday: string;
  deployed: string;
  hour: string;
  actionsThisHour: number;
};

export type AgentState = {
  ledger: LedgerJson;
  breakers: Breakers;
  /** Open time of the last bar the strategy acted on. */
  lastBarT: number;
  lastSupervisedAt: number;
  /** After a stop or take-profit, wait for the signal to go flat before buying again. */
  waitForReset: boolean;
  /** Paper cash in USD, starting at the allocation. */
  cashUsd: number;
  /** Next intent nonce. */
  nonce: number;
  pausedReason?: string;
};

export const ledgerToJson = (l: Ledger): LedgerJson => ({
  day: l.day.toString(),
  spentToday: l.spentToday.toString(),
  deployed: l.deployed.toString(),
  hour: l.hour.toString(),
  actionsThisHour: l.actionsThisHour,
});

export const ledgerFromJson = (l: LedgerJson): Ledger => ({
  day: BigInt(l.day),
  spentToday: BigInt(l.spentToday),
  deployed: BigInt(l.deployed),
  hour: BigInt(l.hour),
  actionsThisHour: l.actionsThisHour,
});
