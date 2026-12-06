import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { erc20Abi, poolManagerAbi, swapRouterAbi } from '@axion/shared';
import {
  encodeAbiParameters,
  isAddressEqual,
  keccak256,
  maxUint256,
} from 'viem';
import type { Env } from '../config/env.js';
import { ChainService } from './chain.service.js';
import { oracleEthPrice } from './chain-reads.js';

const Q96 = 2 ** 96;
/** Uniswap v4 StateLibrary.POOLS_SLOT. */
const POOLS_SLOT = 6n;
/** Re-peg when the pool is further than this from the oracle. */
const TOLERANCE = 0.0015;

/**
 * Test networks only. Nobody arbitrages a test pool, so its price drifts away from the oracle
 * and every trade would fail its oracle floor. Before a live trade the keeper swaps the pool
 * back to the oracle price with a price-limited swap, as an arbitrageur would on mainnet.
 * Needs mintable test tokens; off otherwise.
 */
@Injectable()
export class PoolKeeper {
  private readonly logger = new Logger(PoolKeeper.name);
  private readonly wanted: boolean;
  private funded = false;

  constructor(
    config: ConfigService<Env, true>,
    private readonly chain: ChainService,
  ) {
    this.wanted = config.get('POOL_KEEPER', { infer: true });
  }

  get active(): boolean {
    const d = this.chain.deployment;
    return (
      this.wanted && this.chain.enabled && !!d?.mintableTokens && !!d.swapRouter
    );
  }

  /** USD per ETH in the pool, from its sqrtPriceX96. */
  async poolPrice(): Promise<number> {
    const { deployment: d, client } = this.chain.require();
    const slot = keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'uint256' }],
        [d.poolId, POOLS_SLOT],
      ),
    );
    const word = await client.readContract({
      address: d.poolManager,
      abi: poolManagerAbi,
      functionName: 'extsload',
      args: [slot],
    });
    const sqrtPriceX96 = Number(BigInt(word) & ((1n << 160n) - 1n));
    const raw = (sqrtPriceX96 / Q96) ** 2; // currency1 per currency0, raw units
    return this.usdcFirst() ? 1e12 / raw : raw * 1e12;
  }

  /** Moves the pool to the oracle price if it drifted. Returns the prices for the log. */
  async repeg(): Promise<{
    pool: number;
    oracle: number;
    moved: boolean;
  } | null> {
    if (!this.active) return null;
    const { deployment: d, client } = this.chain.require();
    const [pool, oracle] = await Promise.all([
      this.poolPrice(),
      oracleEthPrice(client, d),
    ]);
    if (Math.abs(pool / oracle - 1) <= TOLERANCE)
      return { pool, oracle, moved: false };

    await this.fund();
    const raw = this.usdcFirst() ? 1e12 / oracle : oracle / 1e12;
    const target = BigInt(Math.floor(Math.sqrt(raw) * Q96));
    // Price falls (currency1 per currency0) when currency0 goes in.
    const rawNow = this.usdcFirst() ? 1e12 / pool : pool / 1e12;
    const zeroForOne = raw < rawNow;
    await this.chain.send(
      { kind: 'keeper', request: { pool, oracle } },
      {
        address: d.swapRouter!,
        abi: swapRouterAbi,
        functionName: 'swap',
        args: [
          d.poolKey,
          {
            zeroForOne,
            amountSpecified: -(10n ** 30n),
            sqrtPriceLimitX96: target,
          },
          { takeClaims: false, settleUsingBurn: false },
          '0x',
        ],
      },
    );
    this.logger.log(`Pool re-pegged ${pool.toFixed(2)} → ${oracle.toFixed(2)}`);
    return { pool, oracle, moved: true };
  }

  private usdcFirst(): boolean {
    const d = this.chain.deployment!;
    return isAddressEqual(d.poolKey.currency0, d.usdc);
  }

  /** Mints test tokens to the relayer and approves the router, once. */
  private async fund(): Promise<void> {
    if (this.funded) return;
    const { deployment: d, client } = this.chain.require();
    const relayer = this.chain.relayer!;
    for (const token of [d.usdc, d.weth]) {
      const balance = await client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [relayer],
      });
      if (balance < 10n ** 29n) {
        await this.chain.send(
          { kind: 'keeper' },
          {
            address: token,
            abi: erc20Abi,
            functionName: 'mint',
            args: [relayer, 10n ** 30n],
          },
        );
      }
      await this.chain.send(
        { kind: 'keeper' },
        {
          address: token,
          abi: erc20Abi,
          functionName: 'approve',
          args: [d.swapRouter!, maxUint256],
        },
      );
    }
    this.funded = true;
  }
}
