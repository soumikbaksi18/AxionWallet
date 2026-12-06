import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiModelReference } from '@nestjs/ai';
import type { ModelRef } from '../agents/agent.types.js';
import type { Env } from '../config/env.js';
import { utcDay } from '../risk/risk.js';
import { DEMO_MODEL, type DemoModel } from './demo-model.js';
import { LlmKeysRepository } from './llm-keys.repository.js';
import { LlmKeysService } from './llm-keys.service.js';
import { ServerModels } from './server-models.service.js';

export type ResolvedModel = {
  model: AiModelReference;
  label: string;
  demo: boolean;
};

/**
 * Turns an agent's model choice into something AiService can call. The server's model is the
 * AiModule default and is rationed per account per day; owners' own keys are not.
 */
@Injectable()
export class ModelResolver {
  readonly demoCallsPerDay: number;

  constructor(
    config: ConfigService<Env, true>,
    @Inject(DEMO_MODEL) readonly demo: DemoModel,
    private readonly keys: LlmKeysService,
    private readonly usage: LlmKeysRepository,
    readonly server: ServerModels,
  ) {
    this.demoCallsPerDay = config.get('DEMO_LLM_CALLS_PER_DAY', {
      infer: true,
    });
  }

  async resolve(
    account: string,
    ref: ModelRef,
    now = Date.now(),
  ): Promise<ResolvedModel> {
    if (ref.kind === 'key')
      return { ...(await this.keys.modelFor(account, ref.keyId)), demo: false };
    if (!this.demo)
      throw new HttpException(
        'The server has no model configured. Add your own key.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const picked =
      ref.model && ref.model !== this.server.defaultId ? ref.model : null;
    if (picked && !(await this.server.isUsable(picked)))
      throw new HttpException(
        `The server's key cannot use ${picked}. Pick another model.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    if (
      !(await this.usage.takeDemoCall(
        account,
        utcDay(now),
        this.demoCallsPerDay,
      ))
    ) {
      throw new HttpException(
        `The shared model allows ${this.demoCallsPerDay} calls per account per day. Add your own key to continue.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (picked)
      return {
        model: this.server.model(picked),
        label: this.server.label(picked),
        demo: true,
      };
    return { model: 'default', label: this.demo.label, demo: true };
  }

  async demoUsage(account: string, now = Date.now()) {
    return {
      used: await this.usage.demoCalls(account, utcDay(now)),
      limit: this.demoCallsPerDay,
    };
  }
}
