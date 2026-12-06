import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Deployment } from '@axion/shared';
import { eq, inArray } from 'drizzle-orm';
import {
  type Abi,
  type Account,
  type Address,
  BaseError,
  type Chain,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  type Hex,
  http,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from 'viem';
import { nonceManager, privateKeyToAccount } from 'viem/accounts';
import { KeyedLock } from '../agents/keyed-lock.js';
import type { Env } from '../config/env.js';
import { ChainSettings } from '../config/settings.module.js';
import type { Database } from '../db/database.js';
import { chainTxs, type ChainTxKind } from '../db/schema.js';

export class ChainError extends Error {
  constructor(
    message: string,
    /** The contract's custom error name, when the call reverted with one. */
    readonly errorName?: string,
  ) {
    super(message);
  }
}

export type ContractCall = {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
};

export type Sent = {
  id: number;
  hash: Hex;
  receipt: TransactionReceipt;
  result: unknown;
};

/** A revert reason a person can read: the custom error name and its arguments when there is one. */
export function describeRevert(e: unknown): {
  message: string;
  errorName?: string;
} {
  if (e instanceof BaseError) {
    const revert = e.walk(
      (x) => x instanceof ContractFunctionRevertedError,
    ) as ContractFunctionRevertedError | null;
    if (revert?.data?.errorName) {
      const args = revert.data.args
        ?.map((a) => (typeof a === 'bigint' ? a.toString() : String(a)))
        .join(', ');
      return {
        message: `${revert.data.errorName}(${args ?? ''})`,
        errorName: revert.data.errorName,
      };
    }
    return { message: e.shortMessage };
  }
  return { message: (e as Error).message };
}

/**
 * The relayer: one EOA that pays gas for signed Axion messages and has no other power. Every
 * transaction is simulated first (a revert costs nothing), saved before it is sent, and
 * followed to its receipt. Live trading is on only when a deployment, an RPC URL and the
 * relayer key are all configured.
 */
@Injectable()
export class ChainService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChainService.name);
  private readonly lock = new KeyedLock();
  readonly deployment: Deployment | null;
  readonly public: PublicClient | null = null;
  private readonly wallet: WalletClient | null = null;
  private readonly account: Account | null = null;
  readonly viemChain: Chain | null = null;

  constructor(
    config: ConfigService<Env, true>,
    settings: ChainSettings,
    @InjectDrizzle() private readonly db: Database,
  ) {
    this.deployment = settings.deployment;
    const rpc = config.get('RPC_URL', { infer: true });
    const key = config.get('RELAYER_PRIVATE_KEY', { infer: true });
    if (!this.deployment || !rpc) return;
    this.viemChain = defineChain({
      id: this.deployment.chainId,
      name:
        { 31337: 'Anvil', 11155111: 'Sepolia' }[this.deployment.chainId] ??
        `Chain ${this.deployment.chainId}`,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
    });
    const transport = http(rpc, { timeout: 30_000 });
    this.public = createPublicClient({
      chain: this.viemChain,
      transport,
      pollingInterval: config.get('RPC_POLL_MS', { infer: true }),
    }) as PublicClient;
    if (!key) return;
    this.account = privateKeyToAccount(key as Hex, { nonceManager });
    this.wallet = createWalletClient({
      account: this.account,
      chain: this.viemChain,
      transport,
    });
  }

  get enabled(): boolean {
    return !!this.wallet;
  }

  get readEnabled(): boolean {
    return !!this.public;
  }

  get relayer(): Address | null {
    return this.account?.address ?? null;
  }

  requireRead(): { deployment: Deployment; client: PublicClient } {
    if (!this.deployment || !this.public) {
      throw new ServiceUnavailableException(
        'Chain reads are not configured on this server (deployment, RPC_URL).',
      );
    }
    return { deployment: this.deployment, client: this.public };
  }

  /** The deployment and client for live transactions. */
  require(): { deployment: Deployment; client: PublicClient } {
    if (!this.wallet) {
      throw new ServiceUnavailableException(
        'Live trading is not configured on this server (deployment, RPC_URL, RELAYER_PRIVATE_KEY).',
      );
    }
    return this.requireRead();
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.readEnabled) {
      this.logger.log(
        'Chain: paper trading only (no deployment or RPC_URL)',
      );
      return;
    }
    const chainId = await this.public!.getChainId().catch(() => null);
    if (chainId !== this.deployment!.chainId) {
      this.logger.error(
        `RPC chain id ${chainId} does not match the deployment's ${this.deployment!.chainId}`,
      );
    }
    if (!this.enabled) {
      this.logger.log(
        `Chain ${this.deployment!.chainId}: read-only (no relayer key)`,
      );
      return;
    }
    this.logger.log(
      `Chain ${this.deployment!.chainId}: relayer ${this.relayer}`,
    );
    await this.recover();
  }

  /**
   * Simulates, records, sends and waits. Throws ChainError when the simulation reverts (nothing
   * is sent) or the transaction reverts on-chain.
   */
  async send(
    meta: {
      kind: ChainTxKind;
      account?: string;
      agentId?: string;
      request?: Record<string, unknown>;
    },
    call: ContractCall,
  ): Promise<Sent> {
    const { client } = this.require();
    const now = Date.now();
    const [row] = await this.db
      .insert(chainTxs)
      .values({
        kind: meta.kind,
        account: meta.account,
        agentId: meta.agentId,
        status: 'pending',
        request: meta.request,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: chainTxs.id });

    // Simulate and send one at a time, so nonces are handed out in order.
    const { hash, result } = await this.lock.run('relayer', async () => {
      let simulated;
      try {
        simulated = await client.simulateContract({
          ...call,
          account: this.account!,
        } as Parameters<PublicClient['simulateContract']>[0]);
      } catch (e) {
        const { message, errorName } = describeRevert(e);
        await this.mark(row.id, {
          status: 'failed',
          error: `simulation: ${message}`,
        });
        throw new ChainError(message, errorName);
      }
      try {
        const sentHash = await this.wallet!.writeContract(
          simulated.request as Parameters<WalletClient['writeContract']>[0],
        );
        await this.mark(row.id, { status: 'sent', hash: sentHash });
        return { hash: sentHash, result: simulated.result };
      } catch (e) {
        const { message } = describeRevert(e);
        await this.mark(row.id, { status: 'failed', error: message });
        throw new ChainError(message);
      }
    });

    const receipt = await client.waitForTransactionReceipt({
      hash,
      timeout: 180_000,
    });
    const ok = receipt.status === 'success';
    await this.mark(row.id, {
      status: ok ? 'confirmed' : 'reverted',
      gasUsed: Number(receipt.gasUsed),
      blockNumber: Number(receipt.blockNumber),
    });
    if (!ok) throw new ChainError(`transaction ${hash} reverted`);
    return { id: row.id, hash, receipt, result };
  }

  /** After a restart: follow transactions that were sent; ones never sent are marked failed. */
  private async recover(): Promise<void> {
    const open = await this.db
      .select()
      .from(chainTxs)
      .where(inArray(chainTxs.status, ['pending', 'sent']));
    for (const tx of open) {
      if (tx.status === 'pending' || !tx.hash) {
        await this.mark(tx.id, {
          status: 'failed',
          error: 'interrupted before it was sent',
        });
        continue;
      }
      try {
        const receipt = await this.public!.waitForTransactionReceipt({
          hash: tx.hash as Hex,
          timeout: 30_000,
        });
        await this.mark(tx.id, {
          status: receipt.status === 'success' ? 'confirmed' : 'reverted',
          gasUsed: Number(receipt.gasUsed),
          blockNumber: Number(receipt.blockNumber),
        });
      } catch {
        this.logger.warn(`Transaction ${tx.hash} still has no receipt`);
      }
    }
  }

  private async mark(
    id: number,
    set: Partial<typeof chainTxs.$inferInsert>,
  ): Promise<void> {
    await this.db
      .update(chainTxs)
      .set({ ...set, updatedAt: Date.now() })
      .where(eq(chainTxs.id, id));
  }
}
