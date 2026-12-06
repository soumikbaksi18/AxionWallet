import { Injectable, Logger } from '@nestjs/common';
import { AiService } from '@nestjs/ai';
import type { ModelRef } from '../agents/agent.types.js';
import { generateJson } from '../llm/json-call.js';
import { ModelResolver } from '../llm/model-resolver.service.js';
import type { SentimentSnapshot } from '../sentiment/lexicon.js';
import type { Regime } from '../strategy/regime.js';
import type { StrategyId } from '../strategy/strategies.js';
import { supervisorAnswerSchema } from './plan.schema.js';
import { SUPERVISOR_INSTRUCTIONS, supervisorPrompt } from './prompts.js';

export type SupervisorVerdict = {
  action: 'KEEP' | 'CLOSE';
  reason: string;
  model: string;
  fallback: boolean;
};

/**
 * A second opinion on an open position between bars. It can only close: it never opens a
 * trade or widens a stop. Any failure means KEEP, so the stop and take-profit stay in charge.
 */
@Injectable()
export class SupervisorService {
  private readonly logger = new Logger(SupervisorService.name);

  constructor(
    private readonly ai: AiService,
    private readonly models: ModelResolver,
  ) {}

  async review(p: {
    account: string;
    model: ModelRef;
    regime: Regime;
    sentiment: SentimentSnapshot;
    position: {
      entryPrice: number;
      stop: number;
      takeProfit: number;
      openedAt: number;
      qty: number;
    };
    price: number;
    strategy: StrategyId;
    signal: string;
    now: number;
  }): Promise<SupervisorVerdict> {
    let label = 'rules';
    try {
      const resolved = await this.models.resolve(p.account, p.model, p.now);
      label = resolved.label;
      const { value } = await generateJson(this.ai, supervisorAnswerSchema, {
        model: resolved.model,
        modelLabel: resolved.label,
        instructions: SUPERVISOR_INSTRUCTIONS,
        prompt: supervisorPrompt(p),
        label: 'agent-supervise',
        maxOutputTokens: 300,
      });
      return {
        action: value.action,
        reason: value.reason.slice(0, 400),
        model: label,
        fallback: false,
      };
    } catch (e) {
      const reason = label.startsWith('litellm/')
        ? 'the gateway could not provide a valid review within its budget'
        : (e as Error).message.slice(0, 200);
      this.logger.warn(`Supervisor kept the position: ${reason}`);
      return {
        action: 'KEEP',
        reason: `no review (${reason}); stops stay in charge`,
        model: label,
        fallback: true,
      };
    }
  }
}
