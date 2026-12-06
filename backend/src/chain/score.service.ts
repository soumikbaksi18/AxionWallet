import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  agentHookAbi,
  postedPayload,
  SCORE_STATES,
  scoreBondAbi,
  TIER_NAMES,
  type ScoreSource,
} from '@axion/shared';
import {
  type Address,
  createPublicClient,
  formatUnits,
  type Hex,
  http,
  type PublicClient,
} from 'viem';
import type { Env } from '../config/env.js';
import { ChainService } from './chain.service.js';

/** Keyless RPCs that serve wide eth_getLogs ranges, by chain. */
const DEFAULT_PUBLIC_RPC: Record<number, string> = {
  11155111: 'https://ethereum-sepolia-rpc.publicnode.com',
};

/**
 * Reads ScoreBond and AxionAgentHook: an agent's standing, the score that is waiting out its
 * challenge window, and the swap fee its account pays right now. It never computes a score
 * itself; the scorer is in @axion/shared and anyone can run it.
 */
@Injectable()
export class ScoreService {
  /** Safe to hand to browsers: it carries no key. Null when the chain has no public RPC. */
  readonly publicRpcUrl: string | null;
  private readonly logs: PublicClient | null;

  constructor(
    config: ConfigService<Env, true>,
    private readonly chain: ChainService,
  ) {
    const d = this.chain.deployment;
    this.publicRpcUrl =
      config.get('PUBLIC_RPC_URL', { infer: true }) ??
      (d ? (DEFAULT_PUBLIC_RPC[d.chainId] ?? null) : null);
    this.logs = this.publicRpcUrl
      ? createPublicClient({ transport: http(this.publicRpcUrl) })
      : this.chain.public;
  }

  get enabled(): boolean {
    return this.chain.readEnabled && !!this.chain.deployment?.scoreBond;
  }

  /** What the scorer in @axion/shared needs to read this deployment. */
  source(): ScoreSource {
    const { deployment: d } = this.chain.requireRead();
    return {
      client: this.logs!,
      ens: d.ens,
      oracle: d.oracle,
      startBlock: BigInt(d.startBlock),
      baseToken: d.usdc,
      token: d.weth,
    };
  }

  /** Null until Phase 6 is deployed. */
  async agent(agentNode: Hex, account: Address) {
    const { deployment: d, client } = this.chain.requireRead();
    if (!d.scoreBond) return null;
    const bond = { address: d.scoreBond, abi: scoreBondAbi } as const;
    const [status, standing, openId, bondAmount, window, maxAge, threshold, fee] =
      await Promise.all([
        client.readContract({
          ...bond,
          functionName: 'status',
          args: [agentNode],
        }),
        client.readContract({
          ...bond,
          functionName: 'standing',
          args: [agentNode],
        }),
        client.readContract({
          ...bond,
          functionName: 'openScore',
          args: [agentNode],
        }),
        client.readContract({ ...bond, functionName: 'bond' }),
        client.readContract({ ...bond, functionName: 'window' }),
        client.readContract({ ...bond, functionName: 'maxAge' }),
        client.readContract({ ...bond, functionName: 'threshold' }),
        d.hook
          ? client.readContract({
              address: d.hook,
              abi: agentHookAbi,
              functionName: 'feeFor',
              args: [account],
            })
          : null,
      ]);
    const [tier, scored, pending] = status;
    const [, finalizedAt, finalB1, finalId] = standing;

    return {
      scoreBond: d.scoreBond,
      hook: d.hook ?? null,
      bondUsd: Number(formatUnits(bondAmount, 6)),
      bond: bondAmount.toString(),
      windowSeconds: Number(window),
      maxAgeSeconds: Number(maxAge),
      threshold,
      /** The LP fee the account pays in the hooked pool right now, in percent. */
      feePercent: fee === null ? null : fee / 10_000,
      tier,
      tierName: TIER_NAMES[tier] ?? 'low',
      scored,
      pending,
      final:
        finalId === 0n
          ? null
          : {
              scoreId: finalId.toString(),
              finalizedAt: Number(finalizedAt) * 1000,
              b1: finalB1.toString(),
              expired: !scored,
            },
      open: openId === 0n ? null : await this.score(openId),
    };
  }

  /** One score record, with the payload it was posted with. */
  async score(scoreId: bigint) {
    const { deployment: d, client } = this.chain.requireRead();
    const bond = { address: d.scoreBond!, abi: scoreBondAbi } as const;
    const [s, window, payload] = await Promise.all([
      client.readContract({ ...bond, functionName: 'scores', args: [scoreId] }),
      client.readContract({ ...bond, functionName: 'window' }),
      postedPayload(
        this.logs!,
        d.scoreBond!,
        scoreId,
        BigInt(d.startBlock),
      ).catch(() => undefined),
    ]);
    return {
      scoreId: scoreId.toString(),
      agent: s.agent,
      account: s.account,
      poster: s.poster,
      challenger:
        s.challenger === '0x0000000000000000000000000000000000000000'
          ? null
          : s.challenger,
      b0: s.b0.toString(),
      b1: s.b1.toString(),
      tier: s.tier,
      state: SCORE_STATES[s.state] ?? 'none',
      postedAt: Number(s.postedAt) * 1000,
      windowEndsAt: (Number(s.postedAt) + Number(window)) * 1000,
      /** By this server's clock; the contract decides by block time. */
      windowOpen: Date.now() < (Number(s.postedAt) + Number(window)) * 1000,
      votesWrong: s.votesWrong,
      votesRight: s.votesRight,
      scoreHash: s.scoreHash,
      payload: payload ?? null,
    };
  }
}
