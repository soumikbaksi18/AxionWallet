import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module.js';
import { MarketModule } from '../market/market.module.js';
import { SentimentModule } from '../sentiment/sentiment.module.js';
import { PlannerService } from './planner.service.js';
import { SupervisorService } from './supervisor.service.js';

@Module({
  imports: [LlmModule, MarketModule, SentimentModule],
  providers: [PlannerService, SupervisorService],
  exports: [PlannerService, SupervisorService],
})
export class BrainModule {}
