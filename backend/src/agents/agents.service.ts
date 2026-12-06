import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EMPTY_LEDGER } from '@axion/shared';
import { backtest } from '../backtest/backtester.js';
import { PlannerService, PLAN_BARS } from '../brain/planner.service.js';
import { PLAN_LIMITS } from '../brain/plan.schema.js';
import type { AgentRow } from '../db/schema.js';
import { LlmKeysRepository } from '../llm/llm-keys.repository.js';
import { ServerModels } from '../llm/server-models.service.js';
import type { Timeframe } from '../market/candles.js';
import { MarketService } from '../market/market.service.js';
import { freshBreakers, utcDay } from '../risk/risk.js';
import type { Headline } from '../sentiment/lexicon.js';
import {
  clampParams,
  positions,
  type StrategyId,
} from '../strategy/strategies.js';
import {
  type AgentConfig,
  type AgentState,
  ledgerToJson,
  type ModelRef,
} from './agent.types.js';
import { AgentEvents } from './agent-events.js';
import { AgentsRepository } from './agents.repository.js';
import { PaperTrader } from './paper-trader.service.js';

const LIVE_ONLY_SIGNED =
  'A live agent changes only through ENS records the owner signs: use the live endpoints';

const isUniqueViolation = (e: unknown): boolean => {
  for (let c: unknown = e; c; c = (c as { cause?: unknown }).cause) {
    const code = (c as { code?: string }).code ?? '';
    if (code.startsWith('SQLITE_CONSTRAINT')) return true;
  }
  return false;
};

export type NewAgent = {
  name: string;
  timeframe: Timeframe;
  config: AgentConfig;
  model: ModelRef;
};

@Injectable()
export class AgentsService {
  constructor(
    private readonly repo: AgentsRepository,
    private readonly keys: LlmKeysRepository,
    private readonly serverModels: ServerModels,
    private readonly planner: PlannerService,
    private readonly market: MarketService,
    private readonly trader: PaperTrader,
    private readonly events: AgentEvents,
  ) {}

  async create(
    account: string,
    input: NewAgent,
    now = Date.now(),
  ): Promise<AgentRow> {
    await this.checkModel(account, input.model);
    const state: AgentState = {
      ledger: ledgerToJson(EMPTY_LEDGER),
      breakers: freshBreakers(utcDay(now)),
      lastBarT: 0,
      lastSupervisedAt: 0,
      waitForReset: false,
      cashUsd: input.config.allocationUsd,
      nonce: 0,
    };
    const agent = await this.insertWithLabel(account, {
      id: randomUUID(),
      account,
      name: input.name,
      status: 'draft',
      mode: 'paper',
      timeframe: input.timeframe,
      config: input.config,
      model: input.model,
      state,
    });
    await this.trader.record(
      { agent, now },
      'status',
      'info',
      `Created with a $${input.config.allocationUsd} allocation on ${input.timeframe} bars`,
    );
    return agent;
  }

  list(account: string) {
    return this.repo.list(account);
  }

  async get(account: string, id: string) {
    const agent = await this.owned(account, id);
    const [open, stats] = await Promise.all([
      this.repo.openPosition(id),
      this.repo.stats(id),
    ]);
    const markPrice = open ? await this.market.price().catch(() => null) : null;
    const openValueUsd =
      open && markPrice ? open.qty * markPrice * 0.9965 : (open?.costUsd ?? 0);
    return {
      ...agent,
      openPosition: open,
      markPrice,
      stats: {
        ...stats,
        winRatePct: stats.trades
          ? Math.round((stats.wins / stats.trades) * 1000) / 10
          : 0,
        equityUsd: Math.round((agent.state.cashUsd + openValueUsd) * 100) / 100,
        unrealizedPnlUsd:
          open && markPrice
            ? Math.round((openValueUsd - open.costUsd) * 100) / 100
            : 0,
      },
    };
  }

  async plan(account: string, id: string, extraHeadlines: Headline[] = []) {
    const agent = await this.owned(account, id);
    if (agent.status === 'revoked')
      throw new ConflictException('This agent was killed');
    const plan = await this.planner.plan({
      account,
      model: agent.model,
      timeframe: agent.timeframe,
      config: agent.config,
      extraHeadlines,
    });
    return this.trader.lock.run(id, async () => {
      const updated = await this.repo.update(id, { plan });
      const summary =
        plan.source === 'llm'
          ? `New plan from ${plan.model}: ${plan.strategy} (confidence ${plan.confidence})`
          : `Rule-based plan: ${plan.strategy} (${plan.fallbackReason})`;
      await this.trader.record(
        { agent: updated!, now: plan.createdAt },
        'plan',
        'info',
        summary,
        {
          rationale: plan.rationale,
          data: {
            strategy: plan.strategy,
            params: plan.params,
            adjustments: plan.adjustments,
            backtest: { ...plan.backtest, equity: undefined },
          },
        },
      );
      return updated!;
    });
  }

  /** What-if backtest for the owner's own settings: no model call. */
  async backtest(
    account: string,
    id: string,
    p: {
      strategy: StrategyId;
      params: Record<string, unknown>;
      stopAtr: number;
      takeProfitAtr: number;
    },
  ) {
    const agent = await this.owned(account, id);
    const candles = await this.market.candles(agent.timeframe, PLAN_BARS);
    const { params, changes } = clampParams(p.strategy, p.params);
    const result = backtest(candles, positions(p.strategy, candles, params), {
      timeframe: agent.timeframe,
      stopAtr: Math.min(
        PLAN_LIMITS.stopAtr.max,
        Math.max(PLAN_LIMITS.stopAtr.min, p.stopAtr),
      ),
      takeProfitAtr: Math.min(
        PLAN_LIMITS.takeProfitAtr.max,
        Math.max(PLAN_LIMITS.takeProfitAtr.min, p.takeProfitAtr),
      ),
    });
    return { params, adjustments: changes, result };
  }

  start(account: string, id: string, mode: 'paper' | 'live') {
    return this.mutate(account, id, async (agent, now) => {
      if (mode === 'live' || agent.mode === 'live')
        throw new ConflictException(LIVE_ONLY_SIGNED);
      if (agent.status === 'revoked')
        throw new ConflictException('This agent was killed');
      if (agent.status === 'active')
        throw new ConflictException('Already running');
      if (!agent.plan)
        throw new ConflictException('Plan the agent before starting it');
      if (now >= agent.config.expiresAt)
        throw new ConflictException('The mandate has expired: extend it first');
      return {
        status: 'active' as const,
        mode,
        state: { ...agent.state, pausedReason: undefined },
        note: `Started in ${mode} mode`,
      };
    });
  }

  pause(account: string, id: string) {
    return this.mutate(account, id, async (agent) => {
      if (agent.mode === 'live') throw new ConflictException(LIVE_ONLY_SIGNED);
      if (agent.status !== 'active')
        throw new ConflictException('The agent is not running');
      return {
        status: 'paused' as const,
        state: { ...agent.state, pausedReason: 'paused by the owner' },
        note: 'Paused by the owner',
      };
    });
  }

  resume(account: string, id: string) {
    return this.mutate(account, id, async (agent, now) => {
      if (agent.mode === 'live') throw new ConflictException(LIVE_ONLY_SIGNED);
      if (agent.status !== 'paused')
        throw new ConflictException('The agent is not paused');
      if (now >= agent.config.expiresAt)
        throw new ConflictException('The mandate has expired: extend it first');
      return {
        status: 'active' as const,
        // Resuming is the owner's acknowledgement: the breakers start over.
        state: {
          ...agent.state,
          pausedReason: undefined,
          breakers: freshBreakers(utcDay(now)),
        },
        note: 'Resumed by the owner; circuit breakers reset',
      };
    });
  }

  /** Revokes the agent for good and sells any open position at market. */
  kill(account: string, id: string) {
    return this.trader.lock.run(id, async () => {
      const agent = await this.owned(account, id);
      if (agent.status === 'revoked')
        throw new ConflictException('Already killed');
      if (agent.mode === 'live') throw new ConflictException(LIVE_ONLY_SIGNED);
      const now = Date.now();
      const ctx = { agent, state: structuredClone(agent.state), now };
      const open = await this.repo.openPosition(id);
      if (open) {
        const price = await this.market.price(now);
        await this.trader.exit(
          ctx,
          open,
          price,
          'kill',
          'the owner killed the agent',
          true,
        );
      }
      const updated = await this.repo.update(id, {
        status: 'revoked',
        state: { ...ctx.state, pausedReason: 'killed by the owner' },
      });
      await this.trader.record(
        { agent: updated!, now },
        'status',
        'info',
        'Killed by the owner: the agent can no longer trade',
      );
      this.events.emit({
        agentId: id,
        account,
        type: 'agent',
        data: { status: 'revoked', state: updated!.state },
      });
      return updated!;
    });
  }

  updateMandate(account: string, id: string, changes: Partial<AgentConfig>) {
    return this.mutate(account, id, async (agent) => {
      if (agent.status === 'revoked')
        throw new ConflictException('This agent was killed');
      if (agent.mode === 'live') throw new ConflictException(LIVE_ONLY_SIGNED);
      const config = { ...agent.config, ...changes };
      if (config.dailyCapUsd > config.allocationUsd)
        throw new UnprocessableEntityException(
          'dailyCapUsd cannot exceed allocationUsd',
        );
      const delta = config.allocationUsd - agent.config.allocationUsd;
      const cashUsd = Math.max(
        0,
        Math.round((agent.state.cashUsd + delta) * 100) / 100,
      );
      const listed = Object.entries(changes)
        .map(
          ([k, v]) =>
            `${k} ${k === 'expiresAt' ? new Date(v as number).toISOString() : v}`,
        )
        .join(', ');
      return {
        config,
        state: { ...agent.state, cashUsd },
        note: `Mandate changed: ${listed}`,
      };
    });
  }

  async decisions(account: string, id: string, limit: number, before?: number) {
    await this.owned(account, id);
    const rows = await this.repo.decisions(id, limit + 1, before);
    const page = rows.slice(0, limit);
    return {
      items: page,
      nextBefore: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async positions(account: string, id: string) {
    await this.owned(account, id);
    return this.repo.positions(id);
  }

  async remove(account: string, id: string) {
    await this.trader.lock.run(id, async () => {
      const agent = await this.owned(account, id);
      if (agent.status === 'active')
        throw new ConflictException('Pause or kill the agent first');
      if (agent.mode === 'live' && agent.status !== 'revoked')
        throw new ConflictException(
          'Revoke the live agent in ENS before deleting it',
        );
      await this.repo.remove(account, id);
    });
  }

  async owned(account: string, id: string): Promise<AgentRow> {
    const agent = await this.repo.find(account, id);
    if (!agent) throw new NotFoundException('No such agent');
    return agent;
  }

  /**
   * Inserts with the first free ENS label (`trader`, `trader-2`, ...). The unique index decides
   * between two creates that pick the same one; the loser tries the next.
   */
  private async insertWithLabel(
    account: string,
    row: Omit<Parameters<AgentsRepository['create']>[0], 'ensLabel'>,
  ): Promise<AgentRow> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const taken = new Set(await this.repo.ensLabels(account));
      let n = 1;
      while (taken.has(n === 1 ? 'trader' : `trader-${n}`)) n++;
      const ensLabel = n === 1 ? 'trader' : `trader-${n}`;
      try {
        return await this.repo.create({ ...row, ensLabel });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
      }
    }
    throw new ConflictException(
      'Could not pick a name for the agent: try again',
    );
  }

  private async checkModel(account: string, model: ModelRef) {
    if (model.kind === 'key' && !(await this.keys.find(account, model.keyId)))
      throw new UnprocessableEntityException('No such model key');
    if (
      model.kind === 'demo' &&
      model.model &&
      !(await this.serverModels.isUsable(model.model))
    )
      throw new UnprocessableEntityException(
        `The server's key cannot use ${model.model}`,
      );
  }

  private mutate(
    account: string,
    id: string,
    change: (
      agent: AgentRow,
      now: number,
    ) => Promise<
      Partial<Pick<AgentRow, 'status' | 'mode' | 'config' | 'state'>> & {
        note: string;
      }
    >,
  ) {
    return this.trader.lock.run(id, async () => {
      const agent = await this.owned(account, id);
      const now = Date.now();
      const { note, ...changes } = await change(agent, now);
      const updated = await this.repo.update(id, changes);
      await this.trader.record(
        { agent: updated!, now },
        'status',
        'info',
        note,
      );
      this.events.emit({
        agentId: id,
        account,
        type: 'agent',
        data: { status: updated!.status, state: updated!.state },
      });
      return updated!;
    });
  }
}
