import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  accountAbi,
  AGENT_KEYS,
  agentNodeOf,
  decodeAccountProof,
  decodeAccounts,
  consentDigest,
  CONSENT_MAX_SECONDS,
  ensServiceOf,
  erc1271Abi,
  erc7930,
  IDENTITY_REGISTRY,
  identityRegistryAbi,
  parseAgentContext,
  parseRegistrationUri,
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
import { ScoreService } from './score.service.js';

/** How many agent labels (`trader` … `trader-12`) the fleet view looks up. */
const FLEET_LABELS = 12;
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
    private readonly scores: ScoreService,
    @InjectDrizzle() private readonly db: Database,
  ) {}

  async lookup(input: string) {
    const { deployment: d, client } = this.chain.requireRead();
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
        /** The account's agents: the subnames it owns under its own name. */
        fleet:
          account && account.node === node
            ? await this.fleet(name, node, owner)
            : [],
      };
    }

    const parentName = name.slice(name.indexOf('.') + 1);
    const parentNode = nodeOf(parentName);
    const identity = await this.identity(name, node, owner);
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
        ...identity,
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
      /** ScoreBond's view of the agent: standing, the score in its challenge window, the fee it pays. */
      scoring: await this.scores.agent(node, owner),
      events: account ? await this.events(owner, node, d) : [],
    };
  }

  /**
   * What the name says about itself in the ENSIP-25, 26, 28 and 31 records, each claim checked
   * against the chain: the registry entry must name this ENS name back, and a listed account
   * must have signed its consent (ERC-1271, so an Axion account answers with SLH-DSA).
   */
  private async identity(name: string, node: Hex, owner: Address) {
    const { deployment: d, client } = this.chain.requireRead();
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

    const [payTo, description, contextRaw, web, mcp, a2a, payRaw, listed] =
      await Promise.all([
        client.readContract({
          ...resolver,
          functionName: 'addr',
          args: [node],
        }),
        text(AGENT_KEYS.description),
        text(AGENT_KEYS.context),
        text(AGENT_KEYS.endpoint('web')),
        text(AGENT_KEYS.endpoint('mcp')),
        text(AGENT_KEYS.endpoint('a2a')),
        data(AGENT_KEYS.paymentPreference),
        data(AGENT_KEYS.accounts(d.chainId)),
      ]);

    const known: [Hex, string][] = [
      [erc7930(d.chainId, d.usdc), 'USDC'],
      [erc7930(d.chainId, d.weth), 'WETH'],
    ];
    const chainName =
      { 1: 'Ethereum', 11155111: 'Sepolia', 31337: 'local chain' }[d.chainId] ??
      `chain ${d.chainId}`;
    const asset = known.find(([id]) => id === payRaw.toLowerCase());

    const now = BigInt(Math.floor(Date.now() / 1000));
    const accounts = await Promise.all(
      decodeAccounts(listed).map(async (account) => {
        const proof = decodeAccountProof(
          await data(AGENT_KEYS.accountProof(d.chainId, account)),
        );
        const inTime =
          !!proof &&
          proof.expiresAt > now &&
          proof.expiresAt <= now + CONSENT_MAX_SECONDS;
        const consented =
          inTime &&
          (await client
            .readContract({
              address: account,
              abi: erc1271Abi,
              functionName: 'isValidSignature',
              args: [
                consentDigest(
                  {
                    node,
                    accountChainId: d.chainId,
                    account,
                    expiresAt: proof.expiresAt,
                  },
                  d.chainId,
                ),
                proof.signature,
              ],
            })
            .then((magic) => magic === '0x1626ba7e')
            .catch(() => false));
        return {
          account,
          chainId: d.chainId,
          expiresAt: proof ? Number(proof.expiresAt) * 1000 : null,
          /** True only when the account itself accepted the signature just now. */
          consented,
          isNameOwner: isAddressEqual(account, owner),
        };
      }),
    );

    return {
      /** Where a payment to this name goes; null when the name has no address record. */
      payTo: payTo === zeroAddress ? null : payTo,
      description: description || null,
      web: web || null,
      /** ENSIP-26 endpoints other agents use: an MCP server and an A2A Agent Card. */
      mcp: mcp || null,
      a2a: a2a || null,
      payIn:
        payRaw === '0x'
          ? null
          : {
              raw: payRaw,
              label: asset ? `${asset[1]} on ${chainName}` : null,
            },
      accounts,
      registry: await this.registryLink(name, contextRaw, text),
    };
  }

  /** ENSIP-25, both directions: the name confirms the entry and the entry names the name. */
  private async registryLink(
    name: string,
    contextRaw: string,
    text: (key: string) => Promise<string>,
  ) {
    const { deployment: d, client } = this.chain.requireRead();
    const claim = parseAgentContext(contextRaw)?.erc8004;
    const registry = IDENTITY_REGISTRY[d.chainId];
    if (
      !claim ||
      !registry ||
      typeof claim.agentId !== 'string' ||
      !/^\d{1,40}$/.test(claim.agentId) ||
      String(claim.registry).toLowerCase() !==
        `eip155:${d.chainId}:${registry}`.toLowerCase()
    )
      return null;
    const entry = { address: registry, abi: identityRegistryAbi } as const;
    const tokenId = BigInt(claim.agentId);
    const [confirmation, uri, holder] = await Promise.all([
      text(
        AGENT_KEYS.registration(erc7930(d.chainId, registry), claim.agentId),
      ),
      client
        .readContract({ ...entry, functionName: 'tokenURI', args: [tokenId] })
        .catch(() => ''),
      client
        .readContract({ ...entry, functionName: 'ownerOf', args: [tokenId] })
        .catch(() => null),
    ]);
    const nameConfirms = confirmation !== '';
    const entryNamesIt = ensServiceOf(parseRegistrationUri(uri)) === name;
    return {
      registry,
      agentId: claim.agentId,
      holder,
      nameConfirms,
      entryNamesIt,
      verified: nameConfirms && entryNamesIt,
    };
  }

  /** Agents are named `trader`, `trader-2`, … under the account's name; each is looked up. */
  private async fleet(parentName: string, parentNode: Hex, account: Address) {
    const { deployment: d, client } = this.chain.requireRead();
    const labels = Array.from({ length: FLEET_LABELS }, (_, i) =>
      i === 0 ? 'trader' : `trader-${i + 1}`,
    );
    const found = await Promise.all(
      labels.map(async (label) => {
        const node = agentNodeOf(parentNode, label);
        const owner = await client.readContract({
          address: d.ens,
          abi: ensRegistryAbi,
          functionName: 'owner',
          args: [node],
        });
        if (!isAddressEqual(owner, account)) return null;
        const read = (functionName: 'text' | 'data', key: string) =>
          client.readContract({
            address: d.resolver,
            abi: resolverAbi,
            functionName,
            args: [node, key],
          });
        const [pqKey, status, model, score] = await Promise.all([
          read('data', ENS_KEYS.pqKey),
          read('text', ENS_KEYS.status),
          read('text', ENS_KEYS.model),
          read('text', ENS_KEYS.score),
        ]);
        if (pqKey === '0x') return null;
        return {
          name: `${label}.${parentName}`,
          node,
          status: parseStatus(status),
          model: model || null,
          score: score || null,
        };
      }),
    );
    return rankFleet(found.filter((a) => a !== null));
  }

  private async account(address: Address) {
    const { client } = this.chain.requireRead();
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

const STATUS_RANK = { active: 0, paused: 1, revoked: 2 } as const;

/** The final score's tier (0 low, 1 fair, 2 high), or -1 for an agent with no final score. */
export function scoreTier(score: string | null): number {
  if (!score) return -1;
  try {
    const tier = (JSON.parse(score) as { tier?: unknown }).tier;
    return typeof tier === 'number' ? tier : -1;
  } catch {
    return -1;
  }
}

/**
 * The fleet, best first: revoked agents last whatever their score, then a higher final score
 * tier first, then active before paused, then by name. Each entry gets its rank, so the
 * weakest living agent is the last one before the revoked ones.
 */
export function rankFleet<
  T extends { name: string; status: keyof typeof STATUS_RANK; score: string | null },
>(fleet: T[]): (T & { rank: number; tier: number | null })[] {
  return fleet
    .map((a) => ({ ...a, tier: scoreTier(a.score) }))
    .sort(
      (a, b) =>
        Number(a.status === 'revoked') - Number(b.status === 'revoked') ||
        b.tier - a.tier ||
        STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
        a.name.localeCompare(b.name),
    )
    .map((a, i) => ({ ...a, rank: i + 1, tier: a.tier < 0 ? null : a.tier }));
}
