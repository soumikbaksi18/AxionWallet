import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { feedOracleAbi } from '@axion/shared';
import { isAddressEqual } from 'viem';
import type { Env } from '../config/env.js';
import { MarketService } from '../market/market.service.js';
import { ChainService } from './chain.service.js';

/** Push when the price moved this much, or the last push is this old. */
const MOVE = 0.002;
const REFRESH_MS = 5 * 60_000;

/**
 * Test networks only: keeps the FeedOracle at the market price, when this relayer is its
 * feeder. Production deployments use a decentralised oracle and turn this off.
 */
@Injectable()
export class OracleFeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(OracleFeeder.name);
  private active = false;
  private running?: Promise<void>;

  constructor(
    config: ConfigService<Env, true>,
    private readonly chain: ChainService,
    private readonly market: MarketService,
  ) {
    this.active = config.get('ORACLE_FEEDER', { infer: true });
  }

  async onApplicationBootstrap(): Promise<void> {
    const d = this.chain.deployment;
    if (!this.active || !this.chain.enabled || d?.oracleKind !== 'feed') {
      this.active = false;
      return;
    }
    const feeder = await this.chain
      .public!.readContract({
        address: d.oracle,
        abi: feedOracleAbi,
        functionName: 'feeder',
      })
      .catch(() => null);
    this.active = !!feeder && isAddressEqual(feeder, this.chain.relayer!);
    if (!this.active)
      this.logger.warn(
        `The relayer is not the oracle's feeder (${feeder}); not pushing prices`,
      );
  }

  @Interval(20_000)
  async tick(): Promise<void> {
    await this.refresh().catch((e: Error) =>
      this.logger.warn(`Oracle push failed: ${e.message}`),
    );
  }

  /** Brings the oracle within 0.2% of the market and under five minutes old. Safe to call often. */
  refresh(): Promise<void> {
    if (!this.active) return Promise.resolve();
    this.running ??= this.push().finally(() => (this.running = undefined));
    return this.running;
  }

  private async push(): Promise<void> {
    const { deployment: d, client } = this.chain.require();
    const price = await this.market.price();
    const [, , updatedAt, usdPrice] = await client.readContract({
      address: d.oracle,
      abi: feedOracleAbi,
      functionName: 'feeds',
      args: [d.weth],
    });
    const current = Number(usdPrice) / 1e18;
    const age = Date.now() - Number(updatedAt) * 1000;
    if (current > 0 && Math.abs(price / current - 1) < MOVE && age < REFRESH_MS)
      return;
    const prices = [10n ** 18n, BigInt(Math.round(price * 1e6)) * 10n ** 12n];
    await this.chain.send(
      { kind: 'oracle', request: { ethUsd: price } },
      {
        address: d.oracle,
        abi: feedOracleAbi,
        functionName: 'setPrices',
        args: [[d.usdc, d.weth], prices],
      },
    );
    this.logger.log(
      `Oracle ETH/USD ${current.toFixed(2)} → ${price.toFixed(2)}`,
    );
  }
}
