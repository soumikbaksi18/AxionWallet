import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ConfigService } from '@nestjs/config';
import {
  accountAbi,
  type CallJson,
  callFromJson,
  erc20Abi,
  factoryAbi,
  type IntentJson,
  intentFromJson,
  intentToJson,
  isValidLabel,
  nodeOf,
  OWNER_NODE,
  oracleFloor,
  verifyIntent,
  verifyOwnerCalls,
} from '@axion/shared';
import { and, desc, eq, gt } from 'drizzle-orm';
import {
  type Address,
  formatUnits,
  type Hex,
  isAddressEqual,
  parseEventLogs,
  parseUnits,
} from 'viem';
import { AccountsRepository } from '../auth/accounts.repository.js';
import type { Owner } from '../auth/auth.types.js';
import type { Env } from '../config/env.js';
import { ChainSettings } from '../config/settings.module.js';
import type { Database } from '../db/database.js';
import { chainEvents, chainTxs } from '../db/schema.js';
import { ChainError, ChainService } from './chain.service.js';
import {
  balances,
  isDeployed,
  nameAvailable,
  nonceOf,
  oracleEthPrice,
  quote,
} from './chain-reads.js';
import { OracleFeeder } from './oracle-feeder.service.js';
import { PoolKeeper } from './pool-keeper.service.js';
import { ScoreService } from './score.service.js';

const FAUCET = {
  usdc: 1_000n * 10n ** 6n,
  weth: 5n * 10n ** 17n,
  everyMs: 10 * 60_000,
};
const MAX_OWNER_CALLS = 8;

/** Turns a ChainError into a 422 the client can show. */
export function chainFailure(e: unknown): never {
  if (e instanceof ChainError)
    throw new UnprocessableEntityException(
      `On-chain call failed: ${e.message}`,
    );
  throw e;
}

/** The owner's account on-chain: deployment, balances, owner-signed calls and swaps. */
@Injectable()
export class AccountService {
  private readonly faucetOn: boolean;

  constructor(
    config: ConfigService<Env, true>,
    private readonly chain: ChainService,
    private readonly settings: ChainSettings,
    private readonly accounts: AccountsRepository,
    private readonly feeder: OracleFeeder,
    private readonly keeper: PoolKeeper,
    private readonly scores: ScoreService,
    @InjectDrizzle() private readonly db: Database,
  ) {
    this.faucetOn = config.get('FAUCET', { infer: true });
  }

  get faucetAvailable(): boolean {
    return (
      this.faucetOn &&
      this.chain.enabled &&
      !!this.chain.deployment?.mintableTokens
    );
  }

  /** What the browser needs before sign-in: chain, addresses, whether live trading works. */
  config() {
    const d = this.chain.deployment;
    return {
      live: this.chain.enabled,
      chainId: this.settings.chainId,
      factory: this.settings.factory,
      implementation: this.settings.implementation,
      relayer: this.chain.relayer,
      faucet: this.faucetAvailable,
      deployment: d
        ? {
            rootName: d.rootName,
            usdc: d.usdc,
            weth: d.weth,
            poolId: d.poolId,
            poolKey: d.poolKey,
            resolver: d.resolver,
            ens: d.ens,
            oracleKind: d.oracleKind,
            poolManager: d.poolManager,
            oracle: d.oracle,
            verifier: d.verifier ?? null,
            policy: d.policy ?? null,
            startBlock: d.startBlock,
            scoreBond: d.scoreBond ?? null,
            hook: d.hook ?? null,
            legacyPoolId: d.legacyPoolId ?? null,
            publicRpcUrl: this.scores.publicRpcUrl,
          }
        : null,
    };
  }

  async nameAvailable(label: string) {
    if (!isValidLabel(label))
      return {
        label,
        available: false,
        reason: 'Use a–z, 0–9 and inner hyphens.',
      };
    if (!this.chain.enabled) return { label, available: true };
    const { deployment, client } = this.chain.require();
    return { label, available: await nameAvailable(client, deployment, label) };
  }

  async info(owner: Owner) {
    const row = await this.accounts.row(owner.address);
    const base = {
      address: owner.address,
      publicKey: owner.publicKey,
      label: row?.label ?? null,
      ensName: row?.label
        ? `${row.label}.${this.chain.deployment?.rootName ?? 'axion.eth'}`
        : null,
      deployTx: row?.deployTx ?? null,
    };
    if (!this.chain.enabled)
      return { ...base, live: false as const, deployed: false };
    const { deployment, client } = this.chain.require();
    const deployed = await isDeployed(client, owner.address);
    const [bal, price, ownerNonce] = await Promise.all([
      balances(client, deployment, owner.address),
      oracleEthPrice(client, deployment).catch(() => null),
      deployed
        ? nonceOf(client, owner.address, OWNER_NODE)
        : Promise.resolve(0n),
    ]);
    return {
      ...base,
      live: true as const,
      deployed,
      ownerNonce: ownerNonce.toString(),
      ethUsd: price,
      balances: {
        usdc: {
          raw: bal.usdc.toString(),
          amount: Number(formatUnits(bal.usdc, 6)),
        },
        weth: {
          raw: bal.weth.toString(),
          amount: Number(formatUnits(bal.weth, 18)),
        },
      },
    };
  }

  async deploy(owner: Owner, label: string) {
    const { deployment, client } = this.chain.require();
    if (!isValidLabel(label) || label.length < 3)
      throw new UnprocessableEntityException(
        'Use 3–63 characters: a–z, 0–9 and inner hyphens.',
      );
    if (await isDeployed(client, owner.address))
      throw new ConflictException('This account is already deployed');
    if (!(await nameAvailable(client, deployment, label)))
      throw new ConflictException(`${label}.${deployment.rootName} is taken`);
    const sent = await this.chain
      .send(
        { kind: 'deploy', account: owner.address, request: { label } },
        {
          address: deployment.factory,
          abi: factoryAbi,
          functionName: 'createAccount',
          args: [owner.publicKey, label],
        },
      )
      .catch(chainFailure);
    if (!isAddressEqual(sent.result as Address, owner.address)) {
      throw new UnprocessableEntityException(
        'The factory deployed a different address than predicted',
      );
    }
    await this.accounts.setDeployed(
      owner.address,
      label,
      sent.hash,
      Date.now(),
    );
    return {
      tx: sent.hash,
      address: owner.address,
      ensName: `${label}.${deployment.rootName}`,
      node: nodeOf(`${label}.${deployment.rootName}`),
    };
  }

  /** Test tokens for a local chain: 1,000 USDC and 0.5 WETH, at most every ten minutes. */
  async faucet(owner: Owner) {
    if (!this.faucetAvailable)
      throw new ConflictException('This network has no faucet');
    const { deployment } = this.chain.require();
    const [recent] = await this.db
      .select({ id: chainTxs.id })
      .from(chainTxs)
      .where(
        and(
          eq(chainTxs.account, owner.address),
          eq(chainTxs.kind, 'faucet'),
          eq(chainTxs.status, 'confirmed'),
          gt(chainTxs.createdAt, Date.now() - FAUCET.everyMs),
        ),
      )
      .limit(1);
    if (recent)
      throw new ConflictException('The faucet gives once every ten minutes');
    const hashes: string[] = [];
    for (const [token, amount] of [
      [deployment.usdc, FAUCET.usdc],
      [deployment.weth, FAUCET.weth],
    ] as const) {
      const sent = await this.chain
        .send(
          { kind: 'faucet', account: owner.address },
          {
            address: token,
            abi: erc20Abi,
            functionName: 'mint',
            args: [owner.address, amount],
          },
        )
        .catch(chainFailure);
      hashes.push(sent.hash);
    }
    return { usdc: 1000, weth: 0.5, txs: hashes };
  }

  /** Relays an owner-signed batch after checking the signature, so a bad one costs no gas. */
  async ownerCalls(
    owner: Owner,
    op: { calls: CallJson[]; nonce: string; deadline: string; signature: Hex },
  ) {
    const { deployment, client } = this.chain.require();
    if (op.calls.length === 0 || op.calls.length > MAX_OWNER_CALLS)
      throw new UnprocessableEntityException(
        `Send 1 to ${MAX_OWNER_CALLS} calls`,
      );
    const calls = op.calls.map(callFromJson);
    const signed = {
      calls,
      nonce: BigInt(op.nonce),
      deadline: BigInt(op.deadline),
    };
    if (
      !verifyOwnerCalls(
        signed,
        { chainId: deployment.chainId, account: owner.address },
        op.signature,
        owner.publicKey,
      )
    ) {
      throw new UnprocessableEntityException(
        'The signature does not match these calls',
      );
    }
    if (!(await isDeployed(client, owner.address)))
      throw new ConflictException('Deploy the account first');
    const sent = await this.chain
      .send(
        {
          kind: 'owner-calls',
          account: owner.address,
          request: { count: calls.length, nonce: op.nonce },
        },
        {
          address: owner.address,
          abi: accountAbi,
          functionName: 'executeCalls',
          args: [calls, signed.nonce, signed.deadline, op.signature],
        },
      )
      .catch(chainFailure);
    return { tx: sent.hash };
  }

  /**
   * An owner swap's unsigned intent: oracle quote, the minAmountOut floor, the owner's nonce.
   * The browser signs it and sends it back to `swap`.
   */
  async quote(
    owner: Owner,
    p: { tokenIn: 'usdc' | 'weth'; amount: string; slippageBps: number },
  ) {
    const { deployment: d, client } = this.chain.require();
    await this.feeder.refresh();
    const buy = p.tokenIn === 'usdc';
    const amountIn = parseUnits(p.amount, buy ? 6 : 18);
    if (amountIn <= 0n)
      throw new UnprocessableEntityException('Amount must be above zero');
    const tokenIn = buy ? d.usdc : d.weth;
    const tokenOut = buy ? d.weth : d.usdc;
    const out = await quote(client, d, tokenIn, tokenOut, amountIn);
    const nonce = await nonceOf(client, owner.address, OWNER_NODE);
    const intent = intentFromJson({
      agentNode: OWNER_NODE,
      tokenIn,
      tokenOut,
      amountIn: amountIn.toString(),
      minAmountOut: oracleFloor(out, p.slippageBps).toString(),
      poolId: d.poolId,
      recipient: owner.address,
      deadline: String(Math.floor(Date.now() / 1000) + 300),
      nonce: nonce.toString(),
      rationaleHash: `0x${'00'.repeat(32)}`,
    });
    return {
      intent: intentToJson(intent),
      expectedOut: formatUnits(out, buy ? 18 : 6),
      minOut: formatUnits(intent.minAmountOut, buy ? 18 : 6),
      chainId: d.chainId,
    };
  }

  async swap(owner: Owner, p: { intent: IntentJson; signature: Hex }) {
    const { deployment: d } = this.chain.require();
    const intent = intentFromJson(p.intent);
    if (intent.agentNode !== OWNER_NODE)
      throw new UnprocessableEntityException(
        'Owner swaps are signed by the owner',
      );
    if (!isAddressEqual(intent.recipient, owner.address))
      throw new UnprocessableEntityException(
        'The output must go to the account',
      );
    if (intent.poolId !== d.poolId)
      throw new UnprocessableEntityException('Unknown pool');
    if (
      !verifyIntent(
        intent,
        { chainId: d.chainId, account: owner.address },
        p.signature,
        owner.publicKey,
      )
    ) {
      throw new UnprocessableEntityException(
        'The signature does not match this intent',
      );
    }
    await this.keeper.repeg().catch(() => null);
    const sent = await this.chain
      .send(
        {
          kind: 'owner-swap',
          account: owner.address,
          request: { intent: p.intent },
        },
        {
          address: owner.address,
          abi: accountAbi,
          functionName: 'execute',
          args: [intent, d.poolKey, p.signature],
        },
      )
      .catch(chainFailure);
    const [executed] = parseEventLogs({
      abi: accountAbi,
      logs: sent.receipt.logs,
      eventName: 'Executed',
    });
    return {
      tx: sent.hash,
      amountIn: executed?.args.amountIn.toString(),
      amountOut: executed?.args.amountOut.toString(),
    };
  }

  /** On-chain events of this account, newest first. */
  async activity(owner: Owner, limit = 50) {
    return this.db
      .select()
      .from(chainEvents)
      .where(eq(chainEvents.address, owner.address))
      .orderBy(desc(chainEvents.id))
      .limit(limit);
  }

  async transactions(owner: Owner, limit = 30) {
    const rows = await this.db
      .select()
      .from(chainTxs)
      .where(eq(chainTxs.account, owner.address))
      .orderBy(desc(chainTxs.id))
      .limit(limit);
    if (!rows) throw new NotFoundException();
    return rows;
  }
}
