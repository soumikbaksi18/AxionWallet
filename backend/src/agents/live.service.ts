import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  accountAbi,
  agentEndpoints,
  agentNodeOf,
  burnAgentCalls,
  profileCalls,
  agentSetupCalls,
  type AgentStatus,
  type Call,
  callToJson,
  type Consent,
  CONSENT_MAX_SECONDS,
  IDENTITY_REGISTRY,
  identityRegistryAbi,
  intentToJson,
  keypairFromSeed,
  type ModelRecord,
  nodeOf,
  OWNER_NODE,
  ownerCallsDigest,
  policyCall,
  randomSeed,
  registrationFile,
  registrationUri,
  statusCall,
  verifyConsent,
  verifyOwnerCalls,
} from '@axion/shared';
import { ConfigService } from '@nestjs/config';
import type { Subscription } from 'rxjs';
import {
  type Address,
  bytesToHex,
  type Hex,
  isAddressEqual,
  parseEventLogs,
} from 'viem';
import { AccountsRepository } from '../auth/accounts.repository.js';
import type { Owner } from '../auth/auth.types.js';
import { chainFailure } from '../chain/account.service.js';
import { ChainService } from '../chain/chain.service.js';
import { agentStatus, isDeployed, nonceOf } from '../chain/chain-reads.js';
import { Indexer, type RecordChange } from '../chain/indexer.service.js';
import type { Env } from '../config/env.js';
import { type Secrets, SECRETS } from '../config/secrets.js';
import type { AgentRow } from '../db/schema.js';
import { DEMO_MODEL, type DemoModel } from '../llm/demo-model.js';
import { sealSecret } from '../llm/key-cipher.js';
import { LlmKeysRepository } from '../llm/llm-keys.repository.js';
import { MarketService } from '../market/market.service.js';
import { freshBreakers, toMandate, utcDay } from '../risk/risk.js';
import {
  type AgentConfig,
  type AgentState,
  ledgerToJson,
} from './agent.types.js';
import { AgentEvents } from './agent-events.js';
import { AgentsRepository } from './agents.repository.js';
import { agentKeyAad, LiveExecutor } from './live-executor.service.js';
import { PaperTrader } from './paper-trader.service.js';

/** How long the owner has to sign a prepared batch. */
const SIGN_WINDOW_S = 15 * 60;

export type RecordChangeInput = {
  status?: AgentStatus;
  config?: Partial<AgentConfig>;
  /** (Re)publish the agent's web, MCP and A2A endpoints in ENS. */
  endpoints?: boolean;
  /** With status `revoked`: also burn the agent's subname. */
  burn?: boolean;
};

export type SignedBatch = { nonce: string; deadline: string; signature: Hex };
/** The account's ENSIP-28 consent to be listed under the agent's name, signed by its owner. */
export type ConsentInput = { expiresAt: string; signature: Hex };

const LOCAL_STATUS: Record<AgentStatus, AgentRow['status']> = {
  active: 'active',
  paused: 'paused',
  revoked: 'revoked',
};

/**
 * Taking an agent live and changing it afterwards. Every change to a live agent is an ENS
 * record the owner signs in the browser (one OwnerCalls batch); the server builds the batch,
 * the owner signs its digest, the server rebuilds the same batch, checks the signature and
 * relays it. The contract reads those records on every intent, so ENS is the agent's
 * permission, and the indexer brings any change made there back here.
 */
@Injectable()
export class LiveService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LiveService.name);
  private sub?: Subscription;

  constructor(
    private readonly repo: AgentsRepository,
    private readonly trader: PaperTrader,
    private readonly live: LiveExecutor,
    private readonly chain: ChainService,
    private readonly accounts: AccountsRepository,
    private readonly keys: LlmKeysRepository,
    private readonly indexer: Indexer,
    private readonly market: MarketService,
    private readonly events: AgentEvents,
    @Inject(SECRETS) private readonly secrets: Secrets,
    @Inject(DEMO_MODEL) private readonly demo: DemoModel,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    this.sub = this.indexer.records.subscribe((c) => {
      this.onRecord(c).catch((e: Error) =>
        this.logger.warn(`Status sync failed: ${e.message}`),
      );
    });
  }

  onModuleDestroy(): void {
    this.sub?.unsubscribe();
  }

  /**
   * Creates the agent's key if it has none and returns the setup batch for the owner to sign:
   * the subname `<ensLabel>.<owner name>`, its public key, mandate, status and model, and the
   * records that identify it (see shared/src/identity.ts). The agent is entered in the ERC-8004
   * registry first, so the batch can confirm that entry from the name's side.
   */
  prepare(owner: Owner, id: string, consent?: ConsentInput) {
    return this.trader.lock.run(id, async () => {
      let agent = await this.ready(owner, id);
      if (!agent.agentSecret || !agent.agentPublicKey) {
        const { publicKey, secretKey } = keypairFromSeed(randomSeed());
        agent = (await this.repo.update(id, {
          agentPublicKey: publicKey,
          agentSecret: sealSecret(
            bytesToHex(secretKey),
            this.secrets.keyEncryptionKey,
            agentKeyAad(agent.account, agent.id),
          ),
        }))!;
      }
      const target = await this.target(owner, agent);
      agent = await this.register(agent, target);
      const calls = await this.setupCalls(owner, agent, target, consent);
      return {
        ...(await this.batch(owner, calls)),
        registryId: agent.registryId,
        agentName: target.agentName,
        agentNode: target.agentNode,
        publicKey: agent.agentPublicKey!,
      };
    });
  }

  /** Relays the signed setup batch and starts the agent in live mode. */
  activate(
    owner: Owner,
    id: string,
    signed: SignedBatch,
    consent?: ConsentInput,
  ) {
    return this.trader.lock.run(id, async () => {
      const agent = await this.ready(owner, id);
      if (!agent.agentPublicKey)
        throw new ConflictException('Prepare the agent first');
      const target = await this.target(owner, agent);
      const calls = await this.setupCalls(owner, agent, target, consent);
      const tx = await this.relay(owner, agent, calls, signed);
      const now = Date.now();

      // Paper positions do not carry over: close one at the market before going live.
      const open = await this.repo.openPosition(id);
      const ctx = { agent, state: structuredClone(agent.state), now };
      if (open) {
        const price = await this.market.price(now);
        await this.trader.exit(
          ctx,
          open,
          price,
          'go-live',
          'paper position closed when the agent went live',
          true,
        );
      }
      const live = { ...agent, agentNode: target.agentNode };
      const snap = await this.live.snapshot(live);
      const state: AgentState = {
        ...ctx.state,
        ledger: ledgerToJson(snap.ledger),
        nonce: Number(snap.nonce),
        breakers: freshBreakers(utcDay(now)),
        cashUsd: agent.config.allocationUsd,
        lastBarT: 0,
        lastSupervisedAt: 0,
        waitForReset: false,
        pausedReason: undefined,
      };
      const updated = (await this.repo.update(id, {
        mode: 'live',
        status: 'active',
        agentNode: target.agentNode,
        liveAt: now,
        state,
      }))!;
      await this.trader.record(
        { agent: updated, now },
        'chain',
        'info',
        `Live as ${target.agentName}`,
        {
          data: { tx, agentNode: target.agentNode },
        },
      );
      this.emit(updated);
      return { agent: updated, tx, agentName: target.agentName };
    });
  }

  /** The batch for a status or mandate change of a live agent, for the owner to sign. */
  async prepareRecords(owner: Owner, id: string, change: RecordChangeInput) {
    const agent = await this.liveAgent(owner, id);
    const calls = this.recordCalls(
      agent,
      change,
      await this.target(owner, agent),
    );
    return { ...(await this.batch(owner, calls)), change };
  }

  /**
   * Relays a signed status or mandate change and applies it here. Before a revoke, the agent
   * sells its open position while it still may.
   */
  applyRecords(
    owner: Owner,
    id: string,
    change: RecordChangeInput,
    signed: SignedBatch,
  ) {
    return this.trader.lock.run(id, async () => {
      const agent = await this.liveAgent(owner, id);
      const calls = this.recordCalls(
        agent,
        change,
        await this.target(owner, agent),
      );
      const now = Date.now();
      let state = structuredClone(agent.state);

      if (change.status === 'revoked')
        state = await this.closeBeforeRevoke(agent, now);
      const tx = await this.relay(owner, agent, calls, signed);

      let config = agent.config;
      const notes: string[] = [];
      if (change.endpoints) notes.push('endpoints published in ENS');
      if (change.burn) notes.push('name burned');
      if (change.config) {
        config = { ...agent.config, ...change.config };
        const delta = config.allocationUsd - agent.config.allocationUsd;
        state.cashUsd = Math.max(
          0,
          Math.round((state.cashUsd + delta) * 100) / 100,
        );
        notes.push(
          `mandate changed (${Object.keys(change.config).join(', ')})`,
        );
      }
      let status = agent.status;
      if (change.status) {
        status = LOCAL_STATUS[change.status];
        notes.push(`status ${change.status}`);
        if (status === 'active') {
          state.breakers = freshBreakers(utcDay(now));
          state.pausedReason = undefined;
        } else {
          state.pausedReason =
            change.status === 'revoked'
              ? 'killed by the owner'
              : 'paused by the owner';
        }
      }
      const updated = (await this.repo.update(id, { status, config, state }))!;
      await this.trader.record(
        { agent: updated, now },
        'chain',
        'info',
        `Owner signed: ${notes.join('; ')}`,
        {
          data: { tx },
        },
      );
      this.emit(updated);
      return { agent: updated, tx };
    });
  }

  /**
   * The owner's test trade: the agent signs a small buy and it is relayed whatever the
   * off-chain gate says, so the contract's verdict lands on-chain with a transaction hash.
   * An allowed one executes (the WETH stays in the account); after a pause or a tighter cap
   * the same call comes back as an on-chain `Rejected` event. The mandate still bounds it.
   */
  probe(owner: Owner, id: string, usd: number) {
    return this.trader.lock.run(id, async () => {
      const agent = await this.liveAgent(owner, id);
      const now = Date.now();
      const price = await this.market.price(now);
      const result = await this.live.swap(agent, {
        side: 'buy',
        usd,
        qty: 0,
        price,
        rationale: `Owner test trade: buy $${usd} of WETH`,
        now,
        force: true,
      });
      if (result.kind === 'failed')
        throw new UnprocessableEntityException(
          `The test trade was not sent: ${result.message}`,
        );
      const state: AgentState = {
        ...agent.state,
        ledger: ledgerToJson(result.ledger),
        nonce: Number(result.nonce),
      };
      const updated = (await this.repo.update(id, { state }))!;
      const executed = result.kind === 'executed';
      await this.trader.record(
        { agent: updated, now },
        'chain',
        'info',
        executed
          ? `Test trade executed on-chain: $${usd} of WETH`
          : `Test trade rejected on-chain: ${result.code}`,
        { data: { tx: result.tx, intent: intentToJson(result.intent) } },
      );
      this.emit(updated);
      return {
        outcome: result.kind,
        tx: result.tx ?? null,
        code: executed ? null : result.code,
        paid: executed ? result.paid.toString() : null,
        out: executed ? result.out.toString() : null,
      };
    });
  }

  /**
   * An `axion.status` change seen on-chain. Reads the current value rather than trusting the
   * event, so events read late never undo a newer change.
   */
  private async onRecord(c: RecordChange): Promise<void> {
    if (c.key !== 'axion.status') return;
    const found = await this.repo.byNode(c.node);
    if (!found) return;
    await this.trader.lock.run(found.id, async () => {
      const agent = await this.repo.byId(found.id);
      if (!agent || agent.mode !== 'live' || agent.status === 'revoked') return;
      const { deployment, client } = this.chain.require();
      const onChain =
        LOCAL_STATUS[await agentStatus(client, deployment, c.node)];
      if (onChain === agent.status || agent.status === 'draft') return;
      const now = Date.now();
      const state: AgentState = {
        ...agent.state,
        ...(onChain === 'active'
          ? { pausedReason: undefined, breakers: freshBreakers(utcDay(now)) }
          : {
              pausedReason:
                onChain === 'revoked' ? 'revoked in ENS' : 'paused in ENS',
            }),
      };
      const updated = (await this.repo.update(agent.id, {
        status: onChain,
        state,
      }))!;
      await this.trader.record(
        { agent: updated, now },
        'chain',
        'info',
        `ENS status is now ${onChain}`,
        {
          data: { tx: c.txHash, block: c.blockNumber.toString() },
        },
      );
      this.emit(updated);
    });
  }

  private async closeBeforeRevoke(
    agent: AgentRow,
    now: number,
  ): Promise<AgentState> {
    const ctx = { agent, state: structuredClone(agent.state), now };
    const open = await this.repo.openPosition(agent.id);
    if (!open) return ctx.state;
    const price = await this.market.price(now);
    const left = await this.trader.exit(
      ctx,
      open,
      price,
      'kill',
      'the owner is revoking the agent',
      true,
    );
    if (left) {
      // The sale was refused (the agent is paused in ENS, say). The WETH is in the owner's own
      // account either way: close the record at the market value.
      const proceeds = Math.round(left.qty * price * 100) / 100;
      await this.repo.closePosition(left.id, {
        closedAt: now,
        exitPrice: price,
        proceedsUsd: proceeds,
        pnlUsd: Math.round((proceeds - left.costUsd) * 100) / 100,
        exitReason: 'kill-unsold',
      });
      await this.trader.record(
        ctx,
        'status',
        'info',
        `${left.qty.toFixed(5)} WETH stays in the account, unsold`,
      );
    }
    return ctx.state;
  }

  private async ready(owner: Owner, id: string): Promise<AgentRow> {
    this.chain.require();
    const agent = await this.repo.find(owner.address, id);
    if (!agent) throw new NotFoundException('No such agent');
    if (agent.status === 'revoked')
      throw new ConflictException('This agent was killed');
    if (agent.mode === 'live') throw new ConflictException('Already live');
    if (!agent.plan)
      throw new ConflictException('Plan the agent before taking it live');
    if (Date.now() >= agent.config.expiresAt)
      throw new ConflictException('The mandate has expired: extend it first');
    return agent;
  }

  private async liveAgent(owner: Owner, id: string): Promise<AgentRow> {
    this.chain.require();
    const agent = await this.repo.find(owner.address, id);
    if (!agent) throw new NotFoundException('No such agent');
    if (agent.mode !== 'live' || !agent.agentNode)
      throw new ConflictException('This agent is not live');
    if (agent.status === 'revoked')
      throw new ConflictException('This agent was killed');
    return agent;
  }

  private async target(owner: Owner, agent: AgentRow) {
    const { deployment: d, client } = this.chain.require();
    const row = await this.accounts.row(owner.address);
    if (!row?.label || !(await isDeployed(client, owner.address)))
      throw new ConflictException(
        'Deploy the account and claim its name first',
      );
    const parentName = `${row.label}.${d.rootName}`;
    const parentNode = nodeOf(parentName);
    return {
      parentNode,
      agentName: `${agent.ensLabel}.${parentName}`,
      agentNode: agentNodeOf(parentNode, agent.ensLabel),
    };
  }

  /**
   * The web app published in `agent-endpoint[web]`: PUBLIC_WEB_URL, else the sign-in host. A
   * local host is never published, since nobody else could open it.
   */
  private publicWebUrl(): string | undefined {
    const explicit = this.config.get('PUBLIC_WEB_URL', { infer: true });
    return publicUrl(
      explicit ?? `https://${this.config.get('AUTH_DOMAIN', { infer: true })}`,
    );
  }

  /** The profile's public links: the agent's page, its MCP server and its A2A Agent Card. */
  private endpoints(agentName: string) {
    const web = this.publicWebUrl();
    const api = publicUrl(this.config.get('PUBLIC_API_URL', { infer: true }));
    return {
      web: web ? `${web}/verify?name=${agentName}` : undefined,
      ...(api ? agentEndpoints(api, agentName) : {}),
    };
  }

  private profileText(t: { agentName: string }) {
    const parentName = t.agentName.slice(t.agentName.indexOf('.') + 1);
    return {
      parentName,
      description: `Trading agent of ${parentName}. Swaps USDC and WETH on Uniswap v4 within the limits in axion.policy, enforced on-chain by its account.`,
      ...this.endpoints(t.agentName),
    };
  }

  /**
   * Enters the agent in the ERC-8004 Identity Registry, where the chain has one. The registry
   * mints with a safe transfer, which an Axion account cannot receive, so the relayer registers
   * and then hands the entry to the account: after that only the owner's SLH-DSA key can change
   * it. A failure here never blocks going live; the agent just has no registry link.
   */
  private async register(
    agent: AgentRow,
    t: { agentName: string },
  ): Promise<AgentRow> {
    const { deployment: d, client } = this.chain.require();
    const registry = IDENTITY_REGISTRY[d.chainId];
    const relayer = this.chain.relayer;
    if (!registry || !relayer) return agent;
    const meta = {
      kind: 'agent-registry' as const,
      account: agent.account,
      agentId: agent.id,
    };
    try {
      if (!agent.registryId) {
        const { description, web, mcp, a2a } = this.profileText(t);
        const sent = await this.chain.send(meta, {
          address: registry,
          abi: identityRegistryAbi,
          functionName: 'register',
          args: [
            registrationUri(
              registrationFile({
                ensName: t.agentName,
                description,
                web,
                mcp,
                a2a,
              }),
            ),
          ],
        });
        const minted = parseEventLogs({
          abi: identityRegistryAbi,
          eventName: 'Transfer',
          logs: sent.receipt.logs,
        }).find(
          (l) =>
            isAddressEqual(l.address, registry) &&
            isAddressEqual(l.args.to, relayer),
        );
        if (!minted) throw new Error('the registry minted no entry');
        agent = (await this.repo.update(agent.id, {
          registryId: minted.args.tokenId.toString(),
        }))!;
      }
      const tokenId = BigInt(agent.registryId!);
      const holder = await client.readContract({
        address: registry,
        abi: identityRegistryAbi,
        functionName: 'ownerOf',
        args: [tokenId],
      });
      if (isAddressEqual(holder, relayer))
        await this.chain.send(meta, {
          address: registry,
          abi: identityRegistryAbi,
          functionName: 'transferFrom',
          args: [relayer, agent.account as Address, tokenId],
        });
    } catch (e) {
      this.logger.warn(
        `ERC-8004 registration of ${t.agentName} failed: ${(e as Error).message}`,
      );
    }
    return agent;
  }

  /** The owner's consent is checked here, so a bad one never costs a transaction. */
  private consent(
    owner: Owner,
    t: { agentNode: Hex },
    input: ConsentInput | undefined,
  ) {
    if (!input) return undefined;
    const { deployment: d } = this.chain.require();
    const expiresAt = BigInt(input.expiresAt);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const consent: Consent = {
      node: t.agentNode,
      accountChainId: d.chainId,
      account: owner.address,
      expiresAt,
    };
    if (
      expiresAt <= now ||
      expiresAt > now + CONSENT_MAX_SECONDS ||
      !verifyConsent(consent, d.chainId, input.signature, owner.publicKey)
    )
      throw new UnprocessableEntityException(
        'The account consent is not valid for this agent: sign it again',
      );
    return {
      chainId: d.chainId,
      account: owner.address,
      expiresAt,
      signature: input.signature,
    };
  }

  private async setupCalls(
    owner: Owner,
    agent: AgentRow,
    t: { parentNode: Hex; agentName: string; agentNode: Hex },
    consent?: ConsentInput,
  ): Promise<Call[]> {
    const { deployment: d } = this.chain.require();
    const { parentName, description, web, mcp, a2a } = this.profileText(t);
    const registry = IDENTITY_REGISTRY[d.chainId];
    const registration =
      registry && agent.registryId
        ? { chainId: d.chainId, registry, agentId: agent.registryId }
        : undefined;
    return agentSetupCalls(
      {
        ens: d.ens,
        resolver: d.resolver,
        account: agent.account as Address,
        parentNode: t.parentNode,
        label: agent.ensLabel,
      },
      {
        publicKey: agent.agentPublicKey as Hex,
        mandate: toMandate(agent.config, {
          usdc: d.usdc,
          weth: d.weth,
          poolId: d.poolId,
        }),
        model: await this.modelRecord(agent),
        profile: {
          description,
          context: {
            kind: 'axion-trading-agent',
            owner: parentName,
            does: 'Swaps USDC and WETH on Uniswap v4 under an on-chain mandate',
            erc8004: registration && {
              registry: `eip155:${d.chainId}:${registry}`,
              agentId: registration.agentId,
            },
          },
          web,
          mcp,
          a2a,
          payIn: [{ chainId: d.chainId, token: d.usdc }],
          registration,
          consent: this.consent(owner, t, consent),
        },
      },
    );
  }

  private recordCalls(
    agent: AgentRow,
    change: RecordChangeInput,
    { parentNode, agentName }: { parentNode: Hex; agentName: string },
  ): Call[] {
    const { deployment: d } = this.chain.require();
    const node = agent.agentNode as Hex;
    const calls: Call[] = [];
    if (change.config) {
      const config = { ...agent.config, ...change.config };
      if (config.dailyCapUsd > config.allocationUsd)
        throw new UnprocessableEntityException(
          'dailyCapUsd cannot exceed allocationUsd',
        );
      calls.push(
        policyCall(
          d.resolver,
          node,
          toMandate(config, { usdc: d.usdc, weth: d.weth, poolId: d.poolId }),
        ),
      );
    }
    if (change.endpoints) {
      const { web, mcp, a2a } = this.endpoints(agentName);
      if (!web && !mcp && !a2a)
        throw new UnprocessableEntityException(
          'This server has no public URL to publish: set PUBLIC_WEB_URL or PUBLIC_API_URL',
        );
      calls.push(...profileCalls(d.resolver, node, { web, mcp, a2a }));
    }
    if (change.burn) {
      if (change.status !== 'revoked')
        throw new UnprocessableEntityException(
          'Burning a name also revokes the agent',
        );
      calls.push(
        ...burnAgentCalls({
          ens: d.ens,
          resolver: d.resolver,
          parentNode,
          label: agent.ensLabel,
          agentNode: node,
        }),
      );
    } else if (change.status)
      calls.push(statusCall(d.resolver, node, change.status));
    if (!calls.length)
      throw new UnprocessableEntityException('Nothing to change');
    return calls;
  }

  /** The published `axion.model` record: who drives the agent, never the key. */
  private async modelRecord(agent: AgentRow): Promise<ModelRecord> {
    if (agent.model.kind === 'key') {
      const key = await this.keys.find(agent.account, agent.model.keyId);
      if (key) return { provider: key.provider, model: key.model };
    } else if (this.demo) {
      const [provider, ...model] = this.demo.label.split('/');
      return { provider, model: model.join('/') };
    }
    return { provider: 'axion', model: 'rules' };
  }

  private async batch(owner: Owner, calls: Call[]) {
    const { deployment: d, client } = this.chain.require();
    const nonce = await nonceOf(client, owner.address, OWNER_NODE);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + SIGN_WINDOW_S);
    return {
      calls: calls.map(callToJson),
      nonce: nonce.toString(),
      deadline: deadline.toString(),
      digest: ownerCallsDigest(
        { calls, nonce, deadline },
        { chainId: d.chainId, account: owner.address },
      ),
      chainId: d.chainId,
    };
  }

  private async relay(
    owner: Owner,
    agent: AgentRow,
    calls: Call[],
    signed: SignedBatch,
  ): Promise<Hex> {
    const { deployment: d } = this.chain.require();
    const op = {
      calls,
      nonce: BigInt(signed.nonce),
      deadline: BigInt(signed.deadline),
    };
    if (
      !verifyOwnerCalls(
        op,
        { chainId: d.chainId, account: owner.address },
        signed.signature,
        owner.publicKey,
      )
    )
      throw new UnprocessableEntityException(
        'The signature does not match this change: prepare it again',
      );
    const sent = await this.chain
      .send(
        {
          kind: 'owner-calls',
          account: owner.address,
          agentId: agent.id,
          request: { count: calls.length, nonce: signed.nonce },
        },
        {
          address: owner.address,
          abi: accountAbi,
          functionName: 'executeCalls',
          args: [calls, op.nonce, op.deadline, signed.signature],
        },
      )
      .catch(chainFailure);
    return sent.hash;
  }

  private emit(agent: AgentRow) {
    this.events.emit({
      agentId: agent.id,
      account: agent.account,
      type: 'agent',
      data: { status: agent.status, mode: agent.mode, state: agent.state },
    });
  }
}

/** `url` without a trailing slash, or undefined when it is missing, invalid or local. */
function publicUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return undefined;
  }
  if (/^(localhost|127\.|\[::1\])/.test(host)) return undefined;
  return url.replace(/\/$/, '');
}
