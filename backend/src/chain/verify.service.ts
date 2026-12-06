import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  accountAbi,
  decodeMandate,
  ENS_KEYS,
  ensRegistryAbi,
  factoryAbi,
  nodeOf,
  parseStatus,
  REASON,
  rejectCodeFromId,
  resolverAbi,
} from '@axion/shared';
import { desc, eq } from 'drizzle-orm';
import {
  type Address,
  formatUnits,
  type Hex,
  isAddressEqual,
  zeroAddress,
  zeroHash,
} from 'viem';
import { normalize } from 'viem/ens';
import type { Database } from '../db/database.js';
import { chainEvents } from '../db/schema.js';
import { ChainService } from './chain.service.js';
import { isDeployed } from './chain-reads.js';

const EVENTS_SHOWN = 25;
const EVENTS_SCANNED = 400;
const AGENT_EVENTS = new Set(['Executed', 'Rejected', 'AgentReported']);

/**
 * The public verifier: everything shown for a name is read from the registry, the resolver
 * and the account on-chain at request time. Only the list of recent events comes from the
 * indexer's copy of the chain. No sign-in, and nothing here is taken from the agents table.
 */
@Injectable()
export class VerifyService {
  constructor(
    private readonly chain: ChainService,
    @InjectDrizzle() private readonly db: Database,
  ) {}

  async lookup(input: string) {
    const { deployment: d, client } = this.chain.require();
    let name: string;
    try {
      name = normalize(input.trim().toLowerCase());
    } catch {
      throw new UnprocessableEntityException('That is not a valid ENS name');
    }
    if (!name || name.length > 255)
      throw new UnprocessableEntityException('That is not a valid ENS name');
    if (name !== d.rootName && !name.endsWith(`.${d.rootName}`))
      throw new UnprocessableEntityException(
        `Axion names end in .${d.rootName}`,
      );

    const node = nodeOf(name);
    const registry = { address: d.ens, abi: ensRegistryAbi } as const;
    const resolver = { address: d.resolver, abi: resolverAbi } as const;
    const text = (key: string) =>
      client.readContract({
        ...resolver,
        functionName: 'text',
        args: [node, key],
      });
    const data = (key: string) =>
      client.readContract({
        ...resolver,
        functionName: 'data',
        args: [node, key],
      });

    const [block, owner, nameResolver] = await Promise.all([
      client.getBlockNumber(),
      client.readContract({ ...registry, functionName: 'owner', args: [node] }),
      client.readContract({
        ...registry,
        functionName: 'resolver',
        args: [node],
      }),
    ]);
    if (owner === zeroAddress)
      throw new NotFoundException(`${name} is not registered`);

    const base = {
      name,
      node,
      chainId: d.chainId,
      block: block.toString(),
      rootName: d.rootName,
      registry: d.ens,
      resolver: d.resolver,
      /** The resolver the registry lists for this name; records are only read from Axion's. */
      nameResolver,
      owner,
      tokens: { usdc: d.usdc, weth: d.weth },
    };
    if (name === d.rootName) return { ...base, kind: 'root' as const };

    const [pqKey, policyRaw, statusRaw, model, lastAction, score, isAccount] =
      await Promise.all([
        data(ENS_KEYS.pqKey),
        data(ENS_KEYS.policy),
        text(ENS_KEYS.status),
        text(ENS_KEYS.model),
        text(ENS_KEYS.lastAction),
        text(ENS_KEYS.score),
        client.readContract({
          address: d.factory,
          abi: factoryAbi,
          functionName: 'isAccount',
          args: [owner],
        }),
      ]);
    const account = isAccount ? await this.account(owner) : null;

    // Not an agent: the name has no agent key. It may be an account's own name.
    if (pqKey === '0x') {
      return {
        ...base,
        kind:
          account && account.node === node
            ? ('account' as const)
            : ('name' as const),
        account,
      };
    }

    const parentName = name.slice(name.indexOf('.') + 1);
    const parentNode = nodeOf(parentName);
    const [ledger, nonce] = account
      ? await Promise.all([
          client.readContract({
            address: owner,
            abi: accountAbi,
            functionName: 'ledger',
            args: [node],
          }),
          client.readContract({
            address: owner,
            abi: accountAbi,
            functionName: 'nonces',
            args: [node],
          }),
        ])
      : [null, null];

    return {
      ...base,
      kind: 'agent' as const,
      account,
      agent: {
        parentName,
        /** True when the owning account's own name is the parent: trader.alice → alice. */
        parentIsAccountName: !!account && account.node === parentNode,
        /** False when the name's owner is not an account from this factory: nothing enforces the mandate. */
        ownedByAxionAccount: isAccount,
        pqKey,
        status: parseStatus(statusRaw),
        statusRaw,
        model: model || null,
        lastAction: lastAction || null,
        score: score || null,
        policyRaw,
        mandate: this.mandate(policyRaw, d),
        nonce: nonce?.toString() ?? null,
        ledger: ledger
          ? {
              day: ledger.day.toString(),
              hour: ledger.hour.toString(),
              actionsThisHour: ledger.actionsThisHour,
              spentTodayUsd: Number(formatUnits(ledger.spentToday, 6)),
              deployedUsd: Number(formatUnits(ledger.deployed, 6)),
            }
          : null,
      },
      events: account ? await this.events(owner, node, d) : [],
    };
  }

  private async account(address: Address) {
    const { client } = this.chain.require();
    if (!(await isDeployed(client, address))) return null;
    const [ownerKey, node] = await Promise.all([
      client.readContract({
        address,
        abi: accountAbi,
        functionName: 'ownerKey',
      }),
      client.readContract({ address, abi: accountAbi, functionName: 'node' }),
    ]);
    return { address, ownerKey, node: node === zeroHash ? null : node };
  }

  private mandate(raw: Hex, d: { usdc: Address; weth: Address }) {
    if (raw === '0x') return null;
    try {
      const m = decodeMandate(raw);
      const symbol = (t: Address) =>
        isAddressEqual(t, d.usdc)
          ? 'USDC'
          : isAddressEqual(t, d.weth)
            ? 'WETH'
            : t;
      return {
        baseToken: m.baseToken,
        baseSymbol: symbol(m.baseToken),
        tokens: m.tokens,
        tokenSymbols: m.tokens.map(symbol),
        poolId: m.poolId,
        dailyCapUsd: Number(formatUnits(m.dailyCap, 6)),
        allocationCapUsd: Number(formatUnits(m.allocationCap, 6)),
        maxSlippageBps: m.maxSlippageBps,
        expiresAt: Number(m.expiresAt) * 1000,
        expired: Number(m.expiresAt) * 1000 <= Date.now(),
        maxActionsPerHour: m.maxActionsPerHour,
      };
    } catch {
      return null;
    }
  }

  /** The agent's latest Executed, Rejected and AgentReported events, newest first. */
  private async events(
    account: Address,
    node: Hex,
    d: { usdc: Address; weth: Address },
  ) {
    const rows = await this.db
      .select()
      .from(chainEvents)
      .where(eq(chainEvents.address, account))
      .orderBy(desc(chainEvents.id))
      .limit(EVENTS_SCANNED);
    return rows
      .filter((r) => AGENT_EVENTS.has(r.name) && r.args.agentNode === node)
      .slice(0, EVENTS_SHOWN)
      .map((r) => {
        const a = r.args as Record<string, string | number | boolean>;
        const common = {
          name: r.name,
          txHash: r.txHash,
          blockNumber: r.blockNumber,
          at: r.at,
          nonce: String(a.nonce),
        };
        if (r.name === 'Executed') {
          const buy = isAddressEqual(a.tokenIn as Address, d.usdc);
          return {
            ...common,
            side: buy ? 'buy' : 'sell',
            amountIn: formatUnits(BigInt(a.amountIn as string), buy ? 6 : 18),
            amountOut: formatUnits(BigInt(a.amountOut as string), buy ? 18 : 6),
            symbolIn: buy ? 'USDC' : 'WETH',
            symbolOut: buy ? 'WETH' : 'USDC',
          };
        }
        if (r.name === 'Rejected') {
          const code = rejectCodeFromId(Number(a.code));
          return {
            ...common,
            code: code ?? `CODE_${String(a.code)}`,
            reason: code ? REASON[code] : 'Rejected by the policy',
          };
        }
        return {
          ...common,
          lastAction: String(a.lastAction),
          paused: a.paused === true,
        };
      });
  }
}
