import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import {
  type Intent,
  intentToJson,
  type Ledger,
  REASON,
  rollLedger,
} from '@axion/shared';
import {
  type Address,
  formatUnits,
  type Hex,
  keccak256,
  stringToBytes,
} from 'viem';
import { SupervisorService } from '../brain/supervisor.service.js';
import type { Env } from '../config/env.js';
import { ChainSettings } from '../config/settings.module.js';
import type {
  AgentRow,
  DecisionKind,
  DecisionRow,
  PositionRow,
} from '../db/schema.js';
import { type Candle, TIMEFRAME_MS } from '../market/candles.js';
import { checkCandles } from '../market/data-guard.js';
import { MarketService } from '../market/market.service.js';
import {
  afterClose,
  gate,
  onData,
  recordExecution,
  sizeEntry,
  stopsFor,
  unitsToUsd,
} from '../risk/risk.js';
import { SentimentService } from '../sentiment/sentiment.service.js';
import { regimeOf } from '../strategy/regime.js';
import { explainSignal, positions } from '../strategy/strategies.js';
import { AgentEvents } from './agent-events.js';
import {
  type AgentState,
  ledgerFromJson,
  ledgerToJson,
} from './agent.types.js';
import { AgentsRepository } from './agents.repository.js';
import { KeyedLock } from './keyed-lock.js';
import { LiveExecutor } from './live-executor.service.js';

/** Per side, as in the backtests: 0.30% pool fee plus 0.05% slippage. */
export const PAPER_COST = 0.0035;
const SIGNAL_BARS = 300;
const SUPERVISE_EVERY_MS = { own: 15 * 60_000, demo: 60 * 60_000 };

/** The id the paper agent signs intents with until it has an ENS node (live mode). */
export const paperAgentNode = (agentId: string): Hex =>
  keccak256(stringToBytes(`axion.paper:${agentId}`));

type Ctx = { agent: AgentRow; state: AgentState; now: number };

/**
 * Runs paper agents: every few seconds it checks stops against the live price; at each bar
 * close it reads the strategy's signal and enters or exits; every so often the supervisor
 * reviews an open position. Every trade passes the same policy check the account contract
 * runs, and the agent pauses itself when a circuit breaker trips.
 */
@Injectable()
export class PaperTrader {
  private readonly logger = new Logger(PaperTrader.name);
  readonly lock = new KeyedLock();
  private readonly enabled: boolean;
  private running = false;

  constructor(
    config: ConfigService<Env, true>,
    private readonly repo: AgentsRepository,
    private readonly market: MarketService,
    private readonly sentiment: SentimentService,
    private readonly supervisor: SupervisorService,
    private readonly chain: ChainSettings,
    private readonly events: AgentEvents,
    private readonly live: LiveExecutor,
  ) {
    this.enabled = config.get('TRADER_ENABLED', { infer: true });
  }

  @Interval(5_000)
  async loop(): Promise<void> {
    if (!this.enabled || this.running) return;
    this.running = true;
    try {
      await this.tickAll(Date.now());
    } finally {
      this.running = false;
    }
  }

  async tickAll(now: number): Promise<void> {
    for (const id of await this.repo.activeIds()) {
      try {
        await this.lock.run(id, () => this.step(id, now));
      } catch (e) {
        this.logger.error(`Agent ${id} tick failed: ${(e as Error).message}`);
      }
    }
  }

  /** One tick for one agent. Call inside `lock.run(agentId, ...)`. */
  async step(agentId: string, now: number): Promise<void> {
    const agent = await this.repo.byId(agentId);
    if (!agent || agent.status !== 'active' || !agent.plan) return;
    const ctx: Ctx = { agent, state: structuredClone(agent.state), now };

    if (now >= agent.config.expiresAt) {
      await this.pause(ctx, 'mandate expired: the owner must renew it');
      return;
    }

    let open = await this.repo.openPosition(agentId);
    let price: number;
    try {
      price = await this.market.price(now);
    } catch (e) {
      await this.dataFailure(ctx, `price unavailable: ${(e as Error).message}`);
      return;
    }

    if (open && price <= open.stop)
      open = await this.exit(
        ctx,
        open,
        price,
        'stop',
        `price ${price.toFixed(2)} hit the stop ${open.stop.toFixed(2)}`,
      );
    else if (open && price >= open.takeProfit) {
      open = await this.exit(
        ctx,
        open,
        price,
        'take-profit',
        `price ${price.toFixed(2)} reached the take-profit ${open.takeProfit.toFixed(2)}`,
      );
    }
    if (ctx.agent.status !== 'active') return this.save(ctx);

    const step = TIMEFRAME_MS[agent.timeframe];
    const lastClosedOpen = Math.floor(now / step) * step - step;
    const newBar = lastClosedOpen > ctx.state.lastBarT;
    const superviseEvery =
      agent.model.kind === 'demo'
        ? SUPERVISE_EVERY_MS.demo
        : SUPERVISE_EVERY_MS.own;
    const superviseDue = () =>
      !!open &&
      ctx.agent.status === 'active' &&
      now - ctx.state.lastSupervisedAt >= superviseEvery;
    if (!newBar && !superviseDue()) return this.save(ctx);

    let candles: Candle[];
    try {
      candles = await this.market.candles(agent.timeframe, SIGNAL_BARS, now);
    } catch (e) {
      await this.dataFailure(
        ctx,
        `candles unavailable: ${(e as Error).message}`,
      );
      return;
    }
    const check = checkCandles(candles, agent.timeframe, now);
    ctx.state.breakers = onData(
      ctx.state.breakers,
      check.ok,
      check.issues.join('; '),
    );
    if (!check.ok) {
      await this.record(
        ctx,
        'data',
        'info',
        `Skipped: market data failed checks (${check.issues.join('; ')})`,
      );
      if (ctx.state.breakers.tripped)
        await this.pause(
          ctx,
          `self-paused: ${ctx.state.breakers.tripped}`,
          'breaker',
        );
      return this.save(ctx);
    }

    const plan = agent.plan;
    const signal = explainSignal(plan.strategy, candles, plan.params);
    // The clock says a bar closed, but act only once the data has it.
    if (newBar && candles[candles.length - 1].t > ctx.state.lastBarT) {
      ctx.state.lastBarT = candles[candles.length - 1].t;
      const desired =
        positions(plan.strategy, candles, plan.params).at(-1) ?? 0;
      if (desired === 0) {
        ctx.state.waitForReset = false;
        if (open)
          open = await this.exit(
            ctx,
            open,
            price,
            'signal',
            `Signal turned flat: ${signal}`,
          );
      } else if (!open) {
        if (ctx.state.waitForReset) {
          await this.record(
            ctx,
            'skipped',
            'info',
            'Signal still long after a stop or take-profit: waiting for it to reset',
          );
        } else {
          open = await this.enter(ctx, candles, price, signal);
        }
      }
    }

    if (open && superviseDue()) {
      ctx.state.lastSupervisedAt = now;
      const verdict = await this.supervisor.review({
        account: agent.account,
        model: agent.model,
        regime: regimeOf(candles, agent.timeframe),
        sentiment: await this.sentiment.snapshot([], now),
        position: open,
        price,
        strategy: plan.strategy,
        signal,
        now,
      });
      await this.record(
        ctx,
        'supervisor',
        'info',
        `Supervisor: ${verdict.action}`,
        {
          rationale: verdict.reason,
          data: { model: verdict.model, fallback: verdict.fallback },
        },
      );
      if (verdict.action === 'CLOSE') {
        open = await this.exit(
          ctx,
          open,
          price,
          'supervisor',
          `Supervisor closed the position: ${verdict.reason}`,
        );
      }
    }
    await this.save(ctx);
  }

  private async enter(
    ctx: Ctx,
    candles: Candle[],
    price: number,
    signal: string,
  ): Promise<PositionRow | null> {
    const { agent, state, now } = ctx;
    const plan = agent.plan!;
    const regime = regimeOf(candles, agent.timeframe);
    const ledger = rollLedger(
      ledgerFromJson(state.ledger),
      BigInt(Math.floor(now / 1000)),
    );
    const { usd, notes } = sizeEntry({
      config: agent.config,
      sizeFraction: plan.sizeFraction,
      volAnnualPct: regime.volAnnualPct,
      spentTodayUsd: unitsToUsd(ledger.spentToday),
      deployedUsd: unitsToUsd(ledger.deployed),
      cashUsd: state.cashUsd,
    });
    if (usd < 1) {
      await this.record(
        ctx,
        'skipped',
        'info',
        `Signal long, but no room to buy (${notes.join('; ') || 'size below $1'})`,
      );
      return null;
    }
    const rationale = `Buy: ${signal}. Plan ${plan.strategy}, stop ${plan.stopAtr} ATR, take-profit ${plan.takeProfitAtr} ATR.`;
    const fill = await this.fill(ctx, {
      side: 'buy',
      usd,
      qty: usd / (price * (1 + PAPER_COST)),
      price,
      rationale,
      ledger,
      label: `Buy of $${usd.toFixed(2)}`,
    });
    if (!fill) return null;
    // Stops sit around the price actually paid.
    const { stop, takeProfit } = stopsFor(
      fill.price,
      regime.atr,
      plan.stopAtr,
      plan.takeProfitAtr,
    );
    state.cashUsd = Math.round((state.cashUsd - fill.usd) * 100) / 100;
    // The supervisor's first review comes one interval after the entry, not at once.
    state.lastSupervisedAt = now;
    const position = await this.repo.insertPosition({
      agentId: agent.id,
      openedAt: now,
      entryPrice: fill.price,
      qty: fill.qty,
      costUsd: fill.usd,
      stop,
      takeProfit,
    });
    await this.record(
      ctx,
      'entry',
      'executed',
      `Bought ${fill.qty.toFixed(5)} ETH for $${fill.usd.toFixed(2)} at ${fill.price.toFixed(2)}${fill.tx ? ' on-chain' : ''}`,
      {
        rationale,
        rationaleHash: fill.intent.rationaleHash,
        data: {
          intent: intentToJson(fill.intent),
          tx: fill.tx,
          notes,
          stop,
          takeProfit,
          positionId: position.id,
        },
      },
    );
    this.events.emit({
      agentId: agent.id,
      account: agent.account,
      type: 'position',
      data: position,
    });
    return position;
  }

  /**
   * Sells the whole position. Agent exits go through the policy check; an owner's kill of a
   * paper agent does not (the owner's own calls are not bound by the mandate). A live agent's
   * sell is always its own signed intent, so the contract checks it too.
   */
  async exit(
    ctx: Ctx,
    open: PositionRow,
    price: number,
    reason: string,
    why: string,
    byOwner = false,
  ): Promise<PositionRow | null> {
    const { agent, state, now } = ctx;
    const ledger = rollLedger(
      ledgerFromJson(state.ledger),
      BigInt(Math.floor(now / 1000)),
    );
    const rationale = `Sell (${reason}): ${why}`;
    const fill = await this.fill(ctx, {
      side: 'sell',
      usd: Math.floor(open.qty * price * (1 - PAPER_COST) * 100) / 100,
      qty: open.qty,
      price,
      rationale,
      ledger,
      label: 'Sell',
      force: byOwner,
    });
    if (!fill) return open;
    const proceeds = fill.usd;
    const pnl = Math.round((proceeds - open.costUsd) * 100) / 100;
    const closed = await this.repo.closePosition(open.id, {
      closedAt: now,
      exitPrice: fill.price,
      proceedsUsd: proceeds,
      pnlUsd: pnl,
      exitReason: reason,
    });
    if (!closed) return null;
    state.cashUsd = Math.round((state.cashUsd + proceeds) * 100) / 100;
    if (
      reason === 'stop' ||
      reason === 'take-profit' ||
      reason === 'supervisor'
    )
      state.waitForReset = true;
    state.breakers = afterClose(
      state.breakers,
      pnl,
      agent.config.allocationUsd,
      now,
    );
    await this.record(
      ctx,
      'exit',
      'executed',
      `Sold ${open.qty.toFixed(5)} ETH for $${proceeds.toFixed(2)} at ${fill.price.toFixed(2)} (${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)})${fill.tx ? ' on-chain' : ''}`,
      {
        rationale,
        rationaleHash: fill.intent.rationaleHash,
        data: {
          intent: intentToJson(fill.intent),
          tx: fill.tx,
          reason,
          pnlUsd: pnl,
          positionId: open.id,
          byOwner,
        },
      },
    );
    this.events.emit({
      agentId: agent.id,
      account: agent.account,
      type: 'position',
      data: closed,
    });
    if (state.breakers.tripped && ctx.agent.status === 'active')
      await this.pause(
        ctx,
        `self-paused: ${state.breakers.tripped}`,
        'breaker',
      );
    return null;
  }

  /**
   * Fills one side of a trade. Paper: the policy gate, then a simulated fill at the price less
   * costs. Live: the agent's signed intent, relayed to the account and filled by the pool.
   * Records a refusal or failure and returns null; on a fill, updates the ledger and nonce.
   */
  private async fill(
    ctx: Ctx,
    p: {
      side: 'buy' | 'sell';
      usd: number;
      qty: number;
      price: number;
      rationale: string;
      ledger: Ledger;
      label: string;
      force?: boolean;
    },
  ): Promise<{
    usd: number;
    qty: number;
    price: number;
    intent: Intent;
    tx?: Hex;
  } | null> {
    const { agent, state, now } = ctx;
    if (agent.mode === 'live') {
      const inputAsOfMs = state.lastBarT || undefined;
      const r = await this.live.swap(agent, { ...p, now, inputAsOfMs });
      if (r.kind === 'failed') {
        await this.record(
          ctx,
          'chain',
          'info',
          `${p.label} not sent: ${r.message}`,
          {
            rationale: p.rationale,
            rationaleHash: r.intent?.rationaleHash,
            data: { intent: r.intent && intentToJson(r.intent) },
          },
        );
        return null;
      }
      state.ledger = ledgerToJson(r.ledger);
      state.nonce = Number(r.nonce);
      if (r.kind === 'rejected') {
        await this.record(
          ctx,
          'rejected',
          'rejected',
          `${p.label} rejected${r.tx ? ' on-chain' : ''}: ${REASON[r.code]}`,
          {
            code: r.code,
            rationale: p.rationale,
            rationaleHash: r.intent.rationaleHash,
            data: {
              intent: intentToJson(r.intent),
              checks: r.checks,
              tx: r.tx,
            },
          },
        );
        return null;
      }
      const buy = p.side === 'buy';
      const usd = Number(formatUnits(buy ? r.paid : r.out, 6));
      const qty = Number(formatUnits(buy ? r.out : r.paid, 18));
      return { usd, qty, price: usd / qty, intent: r.intent, tx: r.tx };
    }

    const { intent, verdict } = gate({
      side: p.side,
      usd: p.usd,
      qty: p.qty,
      price: p.price,
      rationale: p.rationale,
      config: agent.config,
      chain: this.chain.chain,
      account: agent.account as Address,
      agentNode: paperAgentNode(agent.id),
      ledger: p.ledger,
      status: 'active',
      now,
      nonce: BigInt(state.nonce),
    });
    if (!verdict.ok && !p.force) {
      await this.record(
        ctx,
        'rejected',
        'rejected',
        `${p.label} rejected: ${REASON[verdict.code]}`,
        {
          code: verdict.code,
          rationale: p.rationale,
          rationaleHash: intent.rationaleHash,
          data: { intent: intentToJson(intent), checks: verdict.checks },
        },
      );
      return null;
    }
    state.ledger = ledgerToJson(
      recordExecution(p.ledger, p.side, intent.amountIn, p.usd, now),
    );
    state.nonce += 1;
    return { usd: p.usd, qty: p.qty, price: p.price, intent };
  }

  private async dataFailure(ctx: Ctx, issue: string): Promise<void> {
    ctx.state.breakers = onData(ctx.state.breakers, false, issue);
    await this.record(ctx, 'data', 'info', `Skipped: ${issue}`);
    if (ctx.state.breakers.tripped)
      await this.pause(
        ctx,
        `self-paused: ${ctx.state.breakers.tripped}`,
        'breaker',
      );
    await this.save(ctx);
  }

  private async pause(
    ctx: Ctx,
    reason: string,
    kind: DecisionKind = 'status',
  ): Promise<void> {
    ctx.agent = { ...ctx.agent, status: 'paused' };
    ctx.state.pausedReason = reason;
    await this.record(ctx, kind, 'info', `Paused: ${reason}`);
    await this.save(ctx);
    // A live agent's breaker also pauses it in ENS, with its own signature, so the contract
    // refuses its intents until the owner signs it active again.
    if (kind === 'breaker' && ctx.agent.mode === 'live') {
      try {
        const tx = await this.live.report(ctx.agent, `paused: ${reason}`, true);
        await this.record(ctx, 'chain', 'info', 'Paused itself in ENS', {
          data: { tx },
        });
      } catch (e) {
        await this.record(
          ctx,
          'chain',
          'info',
          `Could not pause itself in ENS: ${(e as Error).message}`,
        );
      }
    }
  }

  async record(
    ctx: { agent: AgentRow; now: number },
    kind: DecisionKind,
    verdict: DecisionRow['verdict'],
    summary: string,
    extra: {
      code?: string;
      rationale?: string;
      rationaleHash?: string;
      data?: Record<string, unknown>;
    } = {},
  ): Promise<DecisionRow> {
    const row = await this.repo.addDecision({
      agentId: ctx.agent.id,
      at: ctx.now,
      kind,
      verdict,
      summary,
      ...extra,
    });
    this.events.emit({
      agentId: ctx.agent.id,
      account: ctx.agent.account,
      type: 'decision',
      data: row,
    });
    return row;
  }

  private async save(ctx: Ctx): Promise<void> {
    const row = await this.repo.update(ctx.agent.id, {
      status: ctx.agent.status,
      state: ctx.state,
    });
    if (row) {
      ctx.agent = row;
      this.events.emit({
        agentId: row.id,
        account: row.account,
        type: 'agent',
        data: { status: row.status, state: row.state },
      });
    }
  }
}
