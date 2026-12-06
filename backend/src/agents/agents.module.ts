import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BrainModule } from '../brain/brain.module.js';
import { ChainModule } from '../chain/chain.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { MarketModule } from '../market/market.module.js';
import { SentimentModule } from '../sentiment/sentiment.module.js';
import { AgentEvents } from './agent-events.js';
import { AgentsController } from './agents.controller.js';
import { AgentsRepository } from './agents.repository.js';
import { AgentsService } from './agents.service.js';
import { LiveExecutor } from './live-executor.service.js';
import { LiveService } from './live.service.js';
import { PaperTrader } from './paper-trader.service.js';

@Module({
  imports: [
    AuthModule,
    BrainModule,
    ChainModule,
    LlmModule,
    MarketModule,
    SentimentModule,
  ],
  controllers: [AgentsController],
  providers: [
    AgentsRepository,
    AgentsService,
    PaperTrader,
    AgentEvents,
    LiveExecutor,
    LiveService,
  ],
  exports: [PaperTrader],
})
export class AgentsModule {}
