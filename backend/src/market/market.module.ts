import { Module } from '@nestjs/common';
import { SentimentModule } from '../sentiment/sentiment.module.js';
import { MarketDataService } from './market-data.service.js';
import { MarketController } from './market.controller.js';
import { MarketService } from './market.service.js';

@Module({
  imports: [SentimentModule],
  controllers: [MarketController],
  providers: [MarketService, MarketDataService],
  exports: [MarketService],
})
export class MarketModule {}
