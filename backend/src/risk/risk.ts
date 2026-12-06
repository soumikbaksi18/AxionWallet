import {
  applyExecution,
  evaluate,
  type Intent,
  type Ledger,
  makeIntent,
  type Mandate,
  oracleFloor,
  rollLedger,
  type Verdict,
} from '@axion/shared';
import { type Address, formatUnits, type Hex, parseUnits } from 'viem';
import type { AgentConfig } from '../agents/agent.types.js';

/**
 * Off-chain risk: position size, stops, circuit breakers, and the gate every proposed trade
 * passes before it is signed (or, in paper mode, simulated). The gate runs the same policy
 * as the account contract, from @axion/shared, so a trade the contract would reject is
 * never sent.
 */

export const BREAKER_LIMITS = {
  /** Realized loss in one UTC day, as % of the allocation. */
  dayLossPct: 5,
  consecutiveLosses: 3,
  /** Ticks in a row with bad market data. */
  dataFailures: 5,
} as const;

export type Breakers = {
  day: string;
  dayLossUsd: number;
  consecutiveLosses: number;
  dataFailures: number;
  tripped?: string;
};

export const freshBreakers = (day: string): Breakers => ({
  day,
  dayLossUsd: 0,
  consecutiveLosses: 0,
  dataFailures: 0,
});

export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** After a closed trade. Trips on the day's loss limit or a losing streak. */
export function afterClose(
  b: Breakers,
  pnlUsd: number,
  allocationUsd: number,
  now: number,
): Breakers {
  const day = utcDay(now);
  const next: Breakers = {
    ...(b.day === day ? b : { ...b, day, dayLossUsd: 0 }),
  };
  if (pnlUsd < 0) {
    next.dayLossUsd += -pnlUsd;
    next.consecutiveLosses += 1;
  } else {
    next.consecutiveLosses = 0;
  }
  if (next.dayLossUsd >= (allocationUsd * BREAKER_LIMITS.dayLossPct) / 100) {
    next.tripped ??= `daily loss $${next.dayLossUsd.toFixed(2)} reached ${BREAKER_LIMITS.dayLossPct}% of allocation`;
  }
  if (next.consecutiveLosses >= BREAKER_LIMITS.consecutiveLosses) {
    next.tripped ??= `${next.consecutiveLosses} losing trades in a row`;
  }
  return next;
}

export function onData(b: Breakers, ok: boolean, issue?: string): Breakers {
  if (ok) return { ...b, dataFailures: 0 };
  const dataFailures = b.dataFailures + 1;
  return {
    ...b,
    dataFailures,
    tripped:
      b.tripped ??
      (dataFailures >= BREAKER_LIMITS.dataFailures
        ? `market data failed ${dataFailures} times (${issue})`
        : undefined),
  };
}

/**
 * Dollars for one entry: the plan's share of the allocation, scaled down when volatility is
 * above target, then cut to what the daily cap and the allocation cap still allow.
 */
export function sizeEntry(p: {
  config: AgentConfig;
  sizeFraction: number;
  volAnnualPct: number;
  spentTodayUsd: number;
  deployedUsd: number;
  cashUsd: number;
  targetVolPct?: number;
}): { usd: number; notes: string[] } {
  const notes: string[] = [];
  const target = p.targetVolPct ?? 60;
  const volScale =
    Number.isFinite(p.volAnnualPct) && p.volAnnualPct > target
      ? Math.max(0.25, target / p.volAnnualPct)
      : 1;
  let usd = p.config.allocationUsd * p.sizeFraction * volScale;
  if (volScale < 1)
    notes.push(
      `volatility ${p.volAnnualPct.toFixed(0)}% scaled size by ${volScale.toFixed(2)}`,
    );
  const room = Math.min(
    p.config.dailyCapUsd - p.spentTodayUsd,
    p.config.allocationUsd - p.deployedUsd,
    p.cashUsd,
  );
  if (usd > room) {
    notes.push(`cut to $${Math.max(0, room).toFixed(2)} by caps and cash`);
    usd = room;
  }
  return { usd: Math.max(0, Math.floor(usd * 100) / 100), notes };
}

export function stopsFor(
  entry: number,
  atr: number,
  stopAtr: number,
  takeProfitAtr: number,
) {
  return {
    stop: entry - stopAtr * atr,
    takeProfit: entry + takeProfitAtr * atr,
  };
}

export type Chain = { usdc: Address; weth: Address; poolId: Hex };

export function toMandate(config: AgentConfig, chain: Chain): Mandate {
  return {
    baseToken: chain.usdc,
    tokens: [chain.weth],
    poolId: chain.poolId,
    dailyCap: parseUnits(config.dailyCapUsd.toFixed(6), 6),
    allocationCap: parseUnits(config.allocationUsd.toFixed(6), 6),
    maxSlippageBps: config.maxSlippageBps,
    expiresAt: BigInt(Math.floor(config.expiresAt / 1000)),
    maxActionsPerHour: config.maxActionsPerHour,
  };
}

export const usdUnits = (usd: number) => parseUnits(usd.toFixed(6), 6);
export const wethUnits = (qty: number) => parseUnits(qty.toFixed(18), 18);
export const unitsToUsd = (v: bigint) => Number(formatUnits(v, 6));

/**
 * Builds the intent the agent would sign and checks it with the contract's policy. The
 * oracle quote is the current price, or the on-chain oracle's own quote when given (live
 * mode); minAmountOut sits at the mandate's slippage floor.
 */
export function gate(p: {
  side: 'buy' | 'sell';
  usd: number;
  qty: number;
  price: number;
  rationale: string;
  config: AgentConfig;
  chain: Chain;
  account: Address;
  agentNode: Hex;
  ledger: Ledger;
  status: 'active' | 'paused' | 'revoked';
  now: number;
  nonce: bigint;
  /** The on-chain oracle's quote for exactly this amountIn. */
  oracleAmountOut?: bigint;
  /** Exact amountIn in token units, instead of one derived from usd or qty. */
  amountIn?: bigint;
}): { intent: Intent; verdict: Verdict } {
  const mandate = toMandate(p.config, p.chain);
  const nowSec = BigInt(Math.floor(p.now / 1000));
  const buy = p.side === 'buy';
  const amountIn = p.amountIn ?? (buy ? usdUnits(p.usd) : wethUnits(p.qty));
  const oracleOut =
    p.oracleAmountOut ??
    (buy ? wethUnits(p.usd / p.price) : usdUnits(p.qty * p.price));
  const intent = makeIntent({
    agentNode: p.agentNode,
    tokenIn: buy ? p.chain.usdc : p.chain.weth,
    tokenOut: buy ? p.chain.weth : p.chain.usdc,
    amountIn,
    minAmountOut: oracleFloor(oracleOut, mandate.maxSlippageBps),
    poolId: p.chain.poolId,
    recipient: p.account,
    deadline: nowSec + 300n,
    nonce: p.nonce,
    rationale: p.rationale,
  });
  const verdict = evaluate({
    intent,
    mandate,
    status: p.status,
    account: p.account,
    now: nowSec,
    ledger: rollLedger(p.ledger, nowSec),
    oracleAmountOut: oracleOut,
  });
  return { intent, verdict };
}

export function recordExecution(
  ledger: Ledger,
  side: 'buy' | 'sell',
  amountIn: bigint,
  amountOutUsd: number,
  now: number,
): Ledger {
  return applyExecution(ledger, {
    direction: side,
    amountIn,
    amountOut: side === 'sell' ? usdUnits(amountOutUsd) : 0n,
    now: BigInt(Math.floor(now / 1000)),
  });
}
