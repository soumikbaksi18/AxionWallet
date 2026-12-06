import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { map, type Observable } from 'rxjs';
import { z } from 'zod';
import type { Owner } from '../auth/auth.types.js';
import { TIMEFRAMES } from '../market/candles.js';
import { STRATEGY_IDS } from '../strategy/strategies.js';
import { AgentEvents } from './agent-events.js';
import { AgentsService } from './agents.service.js';

const DAY_MS = 86_400_000;

const configSchema = z.object({
  allocationUsd: z.number().min(10).max(1_000_000),
  dailyCapUsd: z.number().min(1).max(1_000_000),
  maxSlippageBps: z.number().int().min(5).max(300),
  /** Epoch ms, between an hour and 90 days ahead. */
  expiresAt: z.number().int(),
  maxActionsPerHour: z.number().int().min(1).max(30),
});
const checkExpiry = (v: number) =>
  v > Date.now() + 3_600_000 && v < Date.now() + 90 * DAY_MS;

const modelSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('demo') }),
  z.object({ kind: z.literal('key'), keyId: z.uuid() }),
]);

const createSchema = z.object({
  name: z.string().trim().min(1).max(40),
  timeframe: z.enum(TIMEFRAMES).default('1h'),
  config: configSchema
    .refine((c) => c.dailyCapUsd <= c.allocationUsd, {
      path: ['dailyCapUsd'],
      message: 'cannot exceed allocationUsd',
    })
    .refine((c) => checkExpiry(c.expiresAt), {
      path: ['expiresAt'],
      message: 'must be 1 hour to 90 days ahead',
    }),
  model: modelSchema.default({ kind: 'demo' }),
});

const mandateSchema = configSchema
  .partial()
  .refine((c) => Object.keys(c).length > 0, 'nothing to change')
  .refine((c) => c.expiresAt === undefined || checkExpiry(c.expiresAt), {
    path: ['expiresAt'],
    message: 'must be 1 hour to 90 days ahead',
  });

const headlineSchema = z.object({
  title: z.string().trim().min(3).max(300),
  source: z.string().trim().max(80).default('owner'),
});
const planSchema = z
  .object({ extraHeadlines: z.array(headlineSchema).max(5).default([]) })
  .default({ extraHeadlines: [] });

const backtestSchema = z.object({
  strategy: z.enum(STRATEGY_IDS),
  params: z.record(z.string(), z.number()).default({}),
  stopAtr: z.number().default(2),
  takeProfitAtr: z.number().default(4),
});

const startSchema = z
  .object({ mode: z.enum(['paper', 'live']).default('paper') })
  .default({ mode: 'paper' });
const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.coerce.number().int().positive().optional(),
});

@Controller('agents')
export class AgentsController {
  constructor(
    private readonly agents: AgentsService,
    private readonly events: AgentEvents,
  ) {}

  @Post()
  create(
    @CurrentUser() owner: Owner,
    @Body({ schema: createSchema }) body: z.infer<typeof createSchema>,
  ) {
    return this.agents.create(owner.address, body);
  }

  @Get()
  list(@CurrentUser() owner: Owner) {
    return this.agents.list(owner.address);
  }

  @Get(':id')
  get(@CurrentUser() owner: Owner, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.get(owner.address, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.agents.remove(owner.address, id);
  }

  /** Asks the model for a plan. `extraHeadlines` lets the owner test how news moves it. */
  @Post(':id/plan')
  @HttpCode(200)
  plan(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: planSchema }) body: z.infer<typeof planSchema>,
  ) {
    const now = Date.now();
    return this.agents.plan(
      owner.address,
      id,
      body.extraHeadlines.map((h) => ({ ...h, publishedAt: now })),
    );
  }

  @Post(':id/backtest')
  @HttpCode(200)
  backtest(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: backtestSchema }) body: z.infer<typeof backtestSchema>,
  ) {
    return this.agents.backtest(owner.address, id, body);
  }

  @Post(':id/start')
  @HttpCode(200)
  start(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: startSchema }) body: z.infer<typeof startSchema>,
  ) {
    return this.agents.start(owner.address, id, body.mode);
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(@CurrentUser() owner: Owner, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.pause(owner.address, id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(@CurrentUser() owner: Owner, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.resume(owner.address, id);
  }

  @Post(':id/kill')
  @HttpCode(200)
  kill(@CurrentUser() owner: Owner, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.kill(owner.address, id);
  }

  @Patch(':id/mandate')
  mandate(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: mandateSchema }) body: z.infer<typeof mandateSchema>,
  ) {
    return this.agents.updateMandate(owner.address, id, body);
  }

  @Get(':id/decisions')
  decisions(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
    @Query({ schema: pageSchema }) q: z.infer<typeof pageSchema>,
  ) {
    return this.agents.decisions(owner.address, id, q.limit, q.before);
  }

  @Get(':id/positions')
  positions(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.agents.positions(owner.address, id);
  }

  /**
   * Live feed of decisions, positions and status. Needs the bearer token, so browsers read it
   * with fetch() streaming rather than EventSource.
   */
  @Sse(':id/events')
  async stream(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Observable<MessageEvent>> {
    await this.agents.owned(owner.address, id);
    return this.events
      .for(owner.address, id)
      .pipe(map((e) => ({ type: e.type, data: e.data as object })));
  }
}
