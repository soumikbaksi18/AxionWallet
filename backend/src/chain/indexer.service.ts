import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Interval } from '@nestjs/schedule';
import { accountAbi, resolverAbi } from '@axion/shared';
import { eq } from 'drizzle-orm';
import { Subject } from 'rxjs';
import { type Address, getAddress, type Hex } from 'viem';
import { AccountsRepository } from '../auth/accounts.repository.js';
import type { Env } from '../config/env.js';
import type { Database } from '../db/database.js';
import { chainEvents, indexerState } from '../db/schema.js';
import { ChainService } from './chain.service.js';

const BATCH_BLOCKS = 2_000n;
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
  private running = false;
  readonly records = new Subject<RecordChange>();

  constructor(
    config: ConfigService<Env, true>,
    private readonly chain: ChainService,
    private readonly accounts: AccountsRepository,
    @InjectDrizzle() private readonly db: Database,
  ) {
    this.wanted = config.get('INDEXER_ENABLED', { infer: true });
  }

  onModuleDestroy(): void {
    this.records.complete();
  }

  @Interval(4_000)
  async tick(): Promise<void> {
    if (!this.wanted || !this.chain.enabled || this.running) return;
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
    const { deployment: d, client } = this.chain.require();
    let from = await this.cursor(BigInt(d.startBlock));
    const head = await client.getBlockNumber();
    while (from <= head) {
      const to =
        from + BATCH_BLOCKS - 1n < head ? from + BATCH_BLOCKS - 1n : head;
      const addresses = (await this.accounts.deployedAddresses()) as Address[];
      const [accountLogs, textLogs] = await Promise.all([
        addresses.length
          ? client.getLogs({
              address: addresses,
              events: ACCOUNT_EVENTS,
              fromBlock: from,
              toBlock: to,
            })
          : Promise.resolve([]),
        client.getLogs({
          address: d.resolver,
          event: TEXT_CHANGED,
          fromBlock: from,
          toBlock: to,
        }),
      ]);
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

  private async cursor(start: bigint): Promise<bigint> {
    const [row] = await this.db
      .select()
      .from(indexerState)
      .where(eq(indexerState.key, 'block'));
    return row ? BigInt(row.value) : start;
  }
}
