import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SentimentService } from '../sentiment/sentiment.service.js';
import { MarketDataService } from './market-data.service.js';

/** Market context for the agent page. Signed-in only, so outsiders cannot spend the data quotas. */
@Controller('market')
export class MarketController {
  constructor(
    private readonly data: MarketDataService,
    private readonly sentiment: SentimentService,
  ) {}

  @Get('overview')
  async overview() {
    const [pair, tape] = await Promise.all([
      this.data.pair().catch(() => null),
      this.data.tape(),
    ]);
    if (!pair && !tape.length)
      throw new ServiceUnavailableException('Market data unavailable');
    return { pair, tape };
  }

  @Get('news')
  news() {
    return this.sentiment.snapshot();
  }
}
