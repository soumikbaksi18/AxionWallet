import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type INestApplication,
  ServiceUnavailableException,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FakeModel, overrideModels } from '@nestjs/ai/testing';
import {
  agentNodeOf,
  callFromJson,
  erc7930,
  erc20Abi,
  keypairFromSeed,
  nodeOf,
  oracleAbi,
  ownerCallsDigest,
  randomSeed,
  resolverAbi,
  signAuth,
  signConsent,
  signOwnerCalls,
} from '@axion/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { type Address, createPublicClient, type Hex, http, toHex } from 'viem';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LiveExecutor } from '../src/agents/live-executor.service.js';
import { PaperTrader } from '../src/agents/paper-trader.service.js';
import { AgentsRepository } from '../src/agents/agents.repository.js';
import { ChainService } from '../src/chain/chain.service.js';
import { Indexer } from '../src/chain/indexer.service.js';
import { MarketService } from '../src/market/market.service.js';
import { series } from './candles.js';

/**
 * Live path against a local chain. Runs only with LIVE_RPC_URL set and the stack deployed:
 *   anvil
 *   cd contracts && forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 \
 *     --broadcast --private-key <anvil key #0>
 *   LIVE_RPC_URL=http://127.0.0.1:8545 npm run test:e2e
 */
const RPC = process.env.LIVE_RPC_URL;
const DEPLOYMENT = new URL(
  '../../contracts/deployments/31337.json',
  import.meta.url,
).pathname;
const ANVIL_KEY_0 =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const HOUR = 3_600_000;

describe.skipIf(!RPC || !existsSync(DEPLOYMENT))('Live trading (anvil)', () => {
  let dir: string;
  const model = new FakeModel();
  const client = createPublicClient({
    transport: http(RPC ?? 'http://127.0.0.1:8545'),
  });
  let app: INestApplication<App>;
  let server: App;
  let token: string;
  let account: Address;
  let ownerSecret: Uint8Array;
  let agentId: string;
  let agentNode: Hex;
  let ensName: string;
  let deployment: {
    usdc: Address;
    weth: Address;
    oracle: Address;
    resolver: Address;
    rootName: string;
  };

  // Candles scaled so the last close is the on-chain oracle's price: the pool stays near it.
  let bars = series(500, { drift: 0.002, noise: 0.004, seed: 3 });
  const market = {
    symbol: 'ETHUSDC',
    candles: async (_tf: string, n: number) => bars.slice(-n),
    price: async () => bars[bars.length - 1].c,
  };

  const auth = () => ({ Authorization: `Bearer ${token}` });

  /** Fetches a batch to sign, signs it as the owner, posts it back. */
  async function signed(
    preparePath: string,
    applyPath: string,
    body: Record<string, unknown> = {},
    wrap = (s: object) => s,
  ) {
    const prep = await request(server)
      .post(preparePath)
      .set(auth())
      .send(body)
      .expect(200);
    const op = {
      calls: (prep.body.calls as never[]).map(callFromJson),
      nonce: BigInt(prep.body.nonce),
      deadline: BigInt(prep.body.deadline),
    };
    const domain = { chainId: 31337, account };
    expect(ownerCallsDigest(op, domain)).toBe(prep.body.digest);
    const signature = signOwnerCalls(op, domain, ownerSecret);
    return request(server)
      .post(applyPath)
      .set(auth())
      .send(
        wrap({
          nonce: prep.body.nonce,
          deadline: prep.body.deadline,
          signature,
        }),
      );
  }

  async function step(at: number) {
    const trader = app.get(PaperTrader);
    await trader.lock.run(agentId, () => trader.step(agentId, at));
  }

  async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean) {
    for (let i = 0; i < 50; i++) {
      const v = await read();
      if (ok(v)) return v;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('timed out');
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'axion-live-'));
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_FILE: join(dir, 'axion.db'),
      TRADER_ENABLED: 'false',
      LLM_PROVIDER: 'deepseek',
      DEEPSEEK_API_KEY: 'test-key-not-real',
      NEWSAPI_KEY: '',
      CHAIN_ID: '31337',
      DEPLOYMENT_FILE: DEPLOYMENT,
      RPC_URL: RPC,
      RELAYER_PRIVATE_KEY: ANVIL_KEY_0,
      INDEXER_ENABLED: 'false',
    });
    const raw = await import(DEPLOYMENT, { with: { type: 'json' } });
    deployment = raw.default;
    const oraclePrice =
      Number(
        await client.readContract({
          address: deployment.oracle,
          abi: oracleAbi,
          functionName: 'quote',
          args: [deployment.weth, deployment.usdc, 10n ** 18n],
        }),
      ) / 1e6;
    const k = oraclePrice / bars[bars.length - 1].c;
    const now = Date.now();
    const lastOpen = Math.floor(now / HOUR) * HOUR - HOUR;
    bars = bars.map((b, i) => ({
      ...b,
      t: lastOpen - (bars.length - 1 - i) * HOUR,
      o: b.o * k,
      h: b.h * k,
      l: b.l * k,
      c: b.c * k,
    }));

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await overrideModels(
      Test.createTestingModule({ imports: [AppModule] }),
      { default: model },
    )
      .overrideProvider(MarketService)
      .useValue(market)
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    server = app.getHttpServer();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('deploys an account with its name and funds it from the faucet', async () => {
    const { publicKey, secretKey } = keypairFromSeed(randomSeed());
    ownerSecret = secretKey;
    const ch = await request(server)
      .post('/auth/challenge')
      .send({ publicKey })
      .expect(200);
    const verified = await request(server)
      .post('/auth/verify')
      .send({
        nonce: ch.body.challenge.nonce,
        signature: signAuth(ch.body.challenge, secretKey),
      })
      .expect(200);
    token = verified.body.accessToken;
    account = verified.body.account;

    const chain = await request(server).get('/chain').expect(200);
    expect(chain.body.live).toBe(true);

    const label = `t${toHex(randomSeed().slice(0, 5)).slice(2)}`;
    await request(server)
      .get(`/chain/names/${label}`)
      .expect(200, { label, available: true });
    const deployed = await request(server)
      .post('/account/deploy')
      .set(auth())
      .send({ label })
      .expect(201);
    expect(deployed.body.address).toBe(account);
    await request(server).post('/account/faucet').set(auth()).expect(200);

    const info = await request(server).get('/account').set(auth()).expect(200);
    expect(info.body.deployed).toBe(true);
    expect(info.body.ensName).toBe(`${label}.${deployment.rootName}`);
    expect(info.body.balances.usdc.amount).toBe(1000);
    ensName = info.body.ensName;
    agentNode = agentNodeOf(nodeOf(ensName), 'trader');
  }, 60_000);

  it('takes a planned agent live with an owner-signed ENS batch', async () => {
    const created = await request(server)
      .post('/agents')
      .set(auth())
      .send({
        name: 'live',
        timeframe: '1h',
        config: {
          allocationUsd: 400,
          dailyCapUsd: 200,
          maxSlippageBps: 100,
          expiresAt: Date.now() + 7 * 86_400_000,
          maxActionsPerHour: 6,
        },
      })
      .expect(201);
    agentId = created.body.id;
    expect(created.body.ensLabel).toBe('trader');
    expect(created.body).not.toHaveProperty('agentSecret');

    model.reply(
      JSON.stringify({
        strategy: 'ema_cross',
        params: { fast: 12, slow: 26 },
        stopAtr: 2,
        takeProfitAtr: 4,
        sizeFraction: 0.25,
        confidence: 0.7,
        rationale: 'Uptrend; EMA cross fits.',
      }),
    );
    await request(server)
      .post(`/agents/${agentId}/plan`)
      .set(auth())
      .send({})
      .expect(200);

    // Plain pause or start in live mode is refused: live changes are signed.
    await request(server)
      .post(`/agents/${agentId}/start`)
      .set(auth())
      .send({ mode: 'live' })
      .expect(409);

    // The account's consent to be listed under the agent's name (ENSIP-28). One signed for
    // another name is refused before anything is sent.
    const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 86_400);
    const consentFor = (node: Hex) => ({
      expiresAt: expiresAt.toString(),
      signature: signConsent(
        { node, accountChainId: 31337, account, expiresAt },
        31337,
        ownerSecret,
      ),
    });
    await request(server)
      .post(`/agents/${agentId}/live/prepare`)
      .set(auth())
      .send({ consent: consentFor(nodeOf('trader.someone-else.axion.eth')) })
      .expect(422);
    const consent = consentFor(agentNode);
    const res = await signed(
      `/agents/${agentId}/live/prepare`,
      `/agents/${agentId}/live/activate`,
      { consent },
      (s) => ({ ...s, consent }),
    );
    expect(res.status).toBe(200);
    const setup = await client.getTransactionReceipt({ hash: res.body.tx });
    console.log(`setup batch gas: ${setup.gasUsed}`);
    // Sepolia refuses a transaction above 16,777,216 gas.
    expect(setup.gasUsed).toBeLessThan(14_000_000n);
    expect(res.body.agent.mode).toBe('live');
    expect(res.body.agent.status).toBe('active');
    expect(res.body.agent.agentNode).toBe(agentNode);
    expect(res.body.agent).not.toHaveProperty('agentSecret');

    const status = await client.readContract({
      address: deployment.resolver,
      abi: resolverAbi,
      functionName: 'text',
      args: [agentNode, 'axion.status'],
    });
    expect(status).toBe('active');
    // The agent's name is payable (it points at the account) and says what it is paid in.
    const record = { address: deployment.resolver, abi: resolverAbi } as const;
    expect(
      await client.readContract({
        ...record,
        functionName: 'addr',
        args: [agentNode],
      }),
    ).toBe(account);
    expect(
      await client.readContract({
        ...record,
        functionName: 'data',
        args: [agentNode, 'payment-preference'],
      }),
    ).toBe(erc7930(31337, deployment.usdc));
    expect(
      await client.readContract({
        ...record,
        functionName: 'text',
        args: [agentNode, 'description'],
      }),
    ).toContain('Trading agent of');

    // The public verifier asks the account itself (ERC-1271, SLH-DSA on-chain) about the consent.
    const agentName = `trader.${ensName}`;
    const seen = await request(server).get(`/verify/${agentName}`).expect(200);
    expect(seen.body.agent.payTo).toBe(account);
    expect(seen.body.agent.payIn.label).toBe('USDC on local chain');
    expect(seen.body.agent.accounts).toEqual([
      {
        account,
        chainId: 31337,
        expiresAt: Number(expiresAt) * 1000,
        consented: true,
        isNameOwner: true,
      },
    ]);
    // No ERC-8004 registry on the local chain, so there is no link to show.
    expect(seen.body.agent.registry).toBeNull();
    const fleet = await request(server).get(`/verify/${ensName}`).expect(200);
    expect(fleet.body.fleet).toEqual([
      expect.objectContaining({ name: agentName, status: 'active' }),
    ]);
    await request(server)
      .post(`/agents/${agentId}/pause`)
      .set(auth())
      .expect(409);
  }, 60_000);

  it('serves agent identity and the account fleet without a relayer', async () => {
    const chain = app.get(ChainService);
    const enabled = vi.spyOn(chain, 'enabled', 'get').mockReturnValue(false);
    const writeClient = vi.spyOn(chain, 'require').mockImplementation(() => {
      throw new ServiceUnavailableException('No relayer configured');
    });
    try {
      const { body: chainConfig } = await request(server).get('/chain').expect(200);
      expect(chainConfig.live).toBe(false);
      const agentName = `trader.${ensName}`;
      const { body: resolved } = await request(server)
        .get(`/verify/${agentName}`)
        .expect(200);
      expect(resolved.agent.status).toBe('active');
      const { body: owner } = await request(server)
        .get(`/verify/${ensName}`)
        .expect(200);
      expect(owner.fleet).toContainEqual(expect.objectContaining({ name: agentName }));
    } finally {
      writeClient.mockRestore();
      enabled.mockRestore();
    }
  });

  it('buys on-chain with an agent-signed intent at the bar close', async () => {
    await step(Date.now());
    const { body: decisions } = await request(server)
      .get(`/agents/${agentId}/decisions`)
      .set(auth())
      .expect(200);
    const entry = decisions.items.find(
      (d: { kind: string }) => d.kind === 'entry',
    );
    expect(entry, JSON.stringify(decisions.items.slice(0, 3))).toBeDefined();
    expect(entry.summary).toMatch(/on-chain$/);
    expect(entry.data.tx).toMatch(/^0x[0-9a-f]{64}$/);
    const digest = entry.data.intent.rationaleHash;
    const { body: published } = await request(server)
      .get(`/decision-receipts/${digest}`)
      .expect(200);
    expect(published.digest).toBe(digest);
    expect(published.receipt).toMatchObject({
      version: 1,
      chainId: 31337,
      account,
      preflight: 'allowed',
      proposal: { agentNode, nonce: entry.data.intent.nonce },
    });
    expect(published.transaction.hash).toBe(entry.data.tx);

    const weth = await client.readContract({
      address: deployment.weth,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account],
    });
    // 0.5 WETH from the faucet plus what the agent bought.
    expect(weth).toBeGreaterThan(5n * 10n ** 17n);
    const agent = await app.get(AgentsRepository).byId(agentId);
    expect(agent!.state.nonce).toBe(1);
    expect(BigInt(agent!.state.ledger.deployed)).toBeGreaterThan(0n);
  }, 60_000);

  it('sells on-chain when the stop is hit', async () => {
    const open = await app.get(AgentsRepository).openPosition(agentId);
    expect(open).not.toBeNull();
    // Drop the market price under the stop; the oracle and pool follow it.
    const last = bars[bars.length - 1];
    const crash = open!.stop * 0.995;
    bars = [
      ...bars.slice(0, -1),
      { ...last, c: crash, l: Math.min(last.l, crash) },
    ];
    await step(Date.now() + 5_000);
    const closed = await app.get(AgentsRepository).positions(agentId);
    expect(closed[0].closedAt).not.toBeNull();
    expect(closed[0].exitReason).toBe('stop');
  }, 60_000);

  it('pauses with an owner signature, and follows a pause the agent signs', async () => {
    const paused = await signed(
      `/agents/${agentId}/live/records/prepare`,
      `/agents/${agentId}/live/records`,
      { status: 'paused' },
      (s) => ({ change: { status: 'paused' }, ...s }),
    );
    expect(paused.status).toBe(200);
    expect(paused.body.agent.status).toBe('paused');

    const resumed = await signed(
      `/agents/${agentId}/live/records/prepare`,
      `/agents/${agentId}/live/records`,
      { status: 'active' },
      (s) => ({ change: { status: 'active' }, ...s }),
    );
    expect(resumed.body.agent.status).toBe('active');

    // The agent pauses itself on-chain (its circuit breaker); the indexer brings it back here.
    const repo = app.get(AgentsRepository);
    await app
      .get(LiveExecutor)
      .report((await repo.byId(agentId))!, 'breaker test', true);
    await app.get(Indexer).sync();
    const synced = await waitFor(
      () => repo.byId(agentId),
      (a) => a?.status === 'paused',
    );
    expect(synced!.state.pausedReason).toBe('paused in ENS');
  }, 60_000);

  it('kills the agent by revoking it in ENS', async () => {
    const killed = await signed(
      `/agents/${agentId}/live/records/prepare`,
      `/agents/${agentId}/live/records`,
      { status: 'revoked' },
      (s) => ({ change: { status: 'revoked' }, ...s }),
    );
    expect(killed.status).toBe(200);
    expect(killed.body.agent.status).toBe('revoked');
    const status = await client.readContract({
      address: deployment.resolver,
      abi: resolverAbi,
      functionName: 'text',
      args: [agentNode, 'axion.status'],
    });
    expect(status).toBe('revoked');
  }, 60_000);
});
