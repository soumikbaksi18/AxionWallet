import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Interval } from '@nestjs/schedule';
import { accountAbi, factoryAbi, resolverAbi } from '@axion/shared';
import { eq } from 'drizzle-orm';
import { Subject } from 'rxjs';
import { type Address, getAddress, type Hex } from 'viem';
import type { Env } from '../config/env.js';
import type { Database } from '../db/database.js';
import { chainEvents, indexerState } from '../db/schema.js';
import { ChainService } from './chain.service.js';

const ACCOUNT_EVENTS = accountAbi.filter((x) => x.type === 'event');
const TEXT_CHANGED = resolverAbi.find(
  (x) => x.type === 'event' && x.name === 'TextChanged',
)!;

export type RecordChange = {
  node: Hex;
  key: string;
  value: string;
  txHash: Hex;
  blockNumber: bigint;
};

const plain = (args: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(args).map(([k, v]) => [
      k,
      typeof v === 'bigint' ? v.toString() : v,
    ]),
  );

/**
 * Reads Axion account events (Executed, Rejected, owner batches, agent reports) and the
 * resolver's text changes into chain_events, block range by block range. Record changes are
 * also published, so an agent whose `axion.status` was changed on-chain by any means stops
 * or resumes here too.
 */
@Injectable()
export class Indexer implements OnModuleDestroy {
  private readonly logger = new Logger(Indexer.name);
  private readonly wanted: boolean;
  private readonly batchBlocks: bigint;
  private running = false;
  private readonly accountCache = new Map<string, boolean>();
  readonly records = new Subject<RecordChange>();

  constructor(
    config: ConfigService<Env, true>,
    private readonly chain: ChainService,
    @InjectDrizzle() private readonly db: Database,
  ) {
    this.wanted = config.get('INDEXER_ENABLED', { infer: true });
    this.batchBlocks = BigInt(
      config.get('INDEXER_BATCH_BLOCKS', { infer: true }),
    );
  }

  onModuleDestroy(): void {
    this.records.complete();
  }

  @Interval(4_000)
  async tick(): Promise<void> {
    if (!this.wanted || !this.chain.readEnabled || this.running) return;
    this.running = true;
    try {
      await this.sync();
    } catch (e) {
      this.logger.warn(`Indexing failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Indexes up to the chain head. Returns the next block to read. */
  async sync(): Promise<bigint> {
    const { deployment: d, client } = this.chain.requireRead();
    let from = await this.cursor(BigInt(d.startBlock));
    const head = await client.getBlockNumber();
    while (from <= head) {
      const to =
        from + this.batchBlocks - 1n < head
          ? from + this.batchBlocks - 1n
          : head;
      // Account events are found by their signatures, from any address, and kept only when
      // the factory says the emitter is one of its accounts. So an account deployed without
      // this server (straight through the factory, or by another relayer) is indexed too.
      const [candidates, textLogs] = await Promise.all([
        client.getLogs({
          events: ACCOUNT_EVENTS,
          fromBlock: from,
          toBlock: to,
        }),
        client.getLogs({
          address: d.resolver,
          event: TEXT_CHANGED,
          fromBlock: from,
          toBlock: to,
        }),
      ]);
      const accountLogs = [];
      for (const log of candidates) {
        if (await this.isAxionAccount(log.address)) accountLogs.push(log);
      }
      const logs = [...accountLogs, ...textLogs].sort(
        (a, b) =>
          Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex,
      );
      const times = new Map<bigint, number>();
      for (const log of logs) {
        if (!times.has(log.blockNumber)) {
          const block = await client.getBlock({ blockNumber: log.blockNumber });
          times.set(log.blockNumber, Number(block.timestamp) * 1000);
        }
        const args = plain(log.args as Record<string, unknown>);
        const inserted = await this.db
          .insert(chainEvents)
          .values({
            blockNumber: Number(log.blockNumber),
            txHash: log.transactionHash,
            logIndex: log.logIndex,
            address: getAddress(log.address),
            name: log.eventName,
            args,
            at: times.get(log.blockNumber)!,
          })
          .onConflictDoNothing()
          .returning({ id: chainEvents.id });
        if (inserted.length && log.eventName === 'TextChanged') {
          this.records.next({
            node: args.node as Hex,
            key: args.key as string,
            value: args.value as string,
            txHash: log.transactionHash,
            blockNumber: log.blockNumber,
          });
        }
      }
      from = to + 1n;
      await this.db
        .insert(indexerState)
        .values({ key: 'block', value: from.toString() })
        .onConflictDoUpdate({
          target: indexerState.key,
          set: { value: from.toString() },
        });
    }
    return from;
  }

  /** Whether the factory deployed `address`. Cached: an account never stops being one. */
  private async isAxionAccount(address: Address): Promise<boolean> {
    const key = address.toLowerCase();
    const known = this.accountCache.get(key);
    if (known !== undefined) return known;
    const { deployment: d, client } = this.chain.requireRead();
    const yes = await client.readContract({
      address: d.factory,
      abi: factoryAbi,
      functionName: 'isAccount',
      args: [address],
    });
    // Only a "yes" is final; an address could become an account later.
    if (yes) this.accountCache.set(key, true);
    return yes;
  }

  /** The cursor points to the next block. Progress is evaluated at the lookup's observed head. */
  async progress(head: bigint, start: bigint) {
    const next = await this.cursor(start);
    return {
      enabled: this.wanted,
      syncing: this.wanted && next <= head,
      indexedThrough: next > start ? (next - 1n).toString() : null,
    };
  }

  private async cursor(start: bigint): Promise<bigint> {
    const [row] = await this.db
      .select()
      .from(indexerState)
      .where(eq(indexerState.key, 'block'));
    return row ? BigInt(row.value) : start;
  }
}
