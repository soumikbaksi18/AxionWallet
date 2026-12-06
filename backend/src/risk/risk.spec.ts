import { EMPTY_LEDGER } from '@axion/shared';
import { describe, expect, it } from 'vitest';
import type { AgentConfig } from '../agents/agent.types.js';
import {
  afterClose,
  type Chain,
  freshBreakers,
  gate,
  onData,
  recordExecution,
  sizeEntry,
  unitsToUsd,
} from './risk.js';

const now = Date.UTC(2026, 11, 6, 12);
const config: AgentConfig = {
  allocationUsd: 1000,
  dailyCapUsd: 300,
  maxSlippageBps: 100,
  expiresAt: now + 7 * 86_400_000,
  maxActionsPerHour: 4,
};
const chain: Chain = {
  usdc: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238',
  weth: '0xfff9976782d46cc05630d1f6ebab18b2324d6b14',
  poolId: `0x${'11'.repeat(32)}`,
};
const account = '0x00000000000000000000000000000000000000aa';
const base = {
  config,
  chain,
  account,
  agentNode: `0x${'22'.repeat(32)}`,
  status: 'active',
  now,
  nonce: 0n,
  rationale: 'test',
} as const;

describe('sizeEntry', () => {
  it('scales down in high volatility and respects the caps', () => {
    const calm = sizeEntry({
      config,
      sizeFraction: 0.2,
      volAnnualPct: 40,
      spentTodayUsd: 0,
      deployedUsd: 0,
      cashUsd: 1000,
    });
    expect(calm.usd).toBe(200);
    const wild = sizeEntry({
      config,
      sizeFraction: 0.2,
      volAnnualPct: 120,
      spentTodayUsd: 0,
      deployedUsd: 0,
      cashUsd: 1000,
    });
    expect(wild.usd).toBe(100);
    const capped = sizeEntry({
      config,
      sizeFraction: 0.5,
      volAnnualPct: 40,
      spentTodayUsd: 250,
      deployedUsd: 0,
      cashUsd: 1000,
    });
    expect(capped.usd).toBe(50);
  });
});

describe('breakers', () => {
  it('trips on three losses in a row', () => {
    let b = freshBreakers('2026-12-06');
    for (let i = 0; i < 3; i++) b = afterClose(b, -1, 1000, now);
    expect(b.tripped).toMatch(/3 losing trades/);
  });

  it('trips on the daily loss limit', () => {
    expect(
      afterClose(freshBreakers('2026-12-06'), -60, 1000, now).tripped,
    ).toMatch(/daily loss/);
  });

  it('trips after repeated data failures and resets on good data', () => {
    let b = freshBreakers('2026-12-06');
    for (let i = 0; i < 4; i++) b = onData(b, false, 'gap');
    expect(b.tripped).toBeUndefined();
    expect(onData(b, true).dataFailures).toBe(0);
    expect(onData(b, false, 'gap').tripped).toMatch(
      /market data failed 5 times/,
    );
  });
});

describe('gate', () => {
  it('passes a buy inside the mandate and books it', () => {
    const { intent, verdict } = gate({
      ...base,
      side: 'buy',
      usd: 200,
      qty: 0.1,
      price: 2000,
      ledger: EMPTY_LEDGER,
    });
    expect(verdict.ok).toBe(true);
    const ledger = recordExecution(
      EMPTY_LEDGER,
      'buy',
      intent.amountIn,
      0,
      now,
    );
    expect(unitsToUsd(ledger.spentToday)).toBe(200);
  });

  it('rejects a buy over the daily cap with the contract code', () => {
    const { verdict } = gate({
      ...base,
      side: 'buy',
      usd: 301,
      qty: 0.15,
      price: 2000,
      ledger: EMPTY_LEDGER,
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.code).toBe('DAILY_CAP');
  });

  it('lets a sell back to USDC through even with the caps used up', () => {
    const full = recordExecution(EMPTY_LEDGER, 'buy', 300_000_000n, 0, now);
    expect(
      gate({
        ...base,
        side: 'buy',
        usd: 10,
        qty: 0.005,
        price: 2000,
        ledger: full,
      }).verdict.ok,
    ).toBe(false);
    expect(
      gate({
        ...base,
        side: 'sell',
        usd: 0,
        qty: 0.15,
        price: 2000,
        ledger: full,
      }).verdict.ok,
    ).toBe(true);
  });

  it('rejects everything when paused', () => {
    const { verdict } = gate({
      ...base,
      status: 'paused',
      side: 'sell',
      usd: 0,
      qty: 0.1,
      price: 2000,
      ledger: EMPTY_LEDGER,
    });
    expect(verdict.ok).toBe(false);
  });
});
