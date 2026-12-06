import { Module } from '@nestjs/common';
import { BrainModule } from '../brain/brain.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { MarketModule } from '../market/market.module.js';
import { SentimentModule } from '../sentiment/sentiment.module.js';
import { AgentEvents } from './agent-events.js';
import { AgentsController } from './agents.controller.js';
import { AgentsRepository } from './agents.repository.js';
import { AgentsService } from './agents.service.js';
import { PaperTrader } from './paper-trader.service.js';

@Module({
  imports: [BrainModule, LlmModule, MarketModule, SentimentModule],
  controllers: [AgentsController],
  providers: [AgentsRepository, AgentsService, PaperTrader, AgentEvents],
  exports: [PaperTrader],
})
export class AgentsModule {}
