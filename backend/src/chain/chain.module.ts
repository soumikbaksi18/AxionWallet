import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { MarketModule } from '../market/market.module.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { ChainService } from './chain.service.js';
import { Indexer } from './indexer.service.js';
import { OracleFeeder } from './oracle-feeder.service.js';
import { PoolKeeper } from './pool-keeper.service.js';
import { ScoreService } from './score.service.js';
import { VerifyService } from './verify.service.js';

@Module({
  imports: [AuthModule, MarketModule],
  controllers: [AccountController],
  providers: [
    ChainService,
    OracleFeeder,
    PoolKeeper,
    Indexer,
    AccountService,
    ScoreService,
    VerifyService,
  ],
  exports: [ChainService, OracleFeeder, PoolKeeper, Indexer, ScoreService],
})
export class ChainModule {}
