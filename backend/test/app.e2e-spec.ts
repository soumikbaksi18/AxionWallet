import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type INestApplication,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FakeModel, overrideModels } from '@nestjs/ai/testing';
import { keypairFromSeed, randomSeed, signAuth } from '@axion/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperTrader } from '../src/agents/paper-trader.service.js';
import { MarketService } from '../src/market/market.service.js';
import { series } from './candles.js';

const HOUR = 3_600_000;
const dir = mkdtempSync(join(tmpdir(), 'axion-e2e-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_FILE: join(dir, 'axion.db'),
  TRADER_ENABLED: 'false',
  LLM_PROVIDER: 'deepseek',
  DEEPSEEK_API_KEY: 'test-key-not-real',
  NEWSAPI_KEY: '',
});

// A steady uptrend whose last bar closed just now, so the EMA cross is long.
const now = Date.now();
const lastOpen = Math.floor(now / HOUR) * HOUR - HOUR;
const all = series(501, {
  drift: 0.002,
  noise: 0.004,
  seed: 3,
  t0: lastOpen - 499 * HOUR,
});
let bars = all.slice(0, 500);
let priceOverride: number | undefined;
const market = {
  symbol: 'ETHUSDC',
  candles: async (_tf: string, n: number) => bars.slice(-n),
  price: async () => priceOverride ?? bars[bars.length - 1].c,
};

const plan = JSON.stringify({
  strategy: 'ema_cross',
  params: { fast: 12, slow: 26 },
  stopAtr: 2,
  takeProfitAtr: 4,
  sizeFraction: 0.25,
  confidence: 0.65,
  rationale:
    'Clear uptrend: EMA(50) rising and ADX high. EMA cross backtested with the best Sharpe.',
});

async function signIn(server: App) {
  const { publicKey, secretKey } = keypairFromSeed(randomSeed());
  const { body } = await request(server)
    .post('/auth/challenge')
    .send({ publicKey })
    .expect(200);
  const signature = signAuth(body.challenge, secretKey);
  return {
    publicKey,
    nonce: body.challenge.nonce as string,
    signature,
    account: body.challenge.account as string,
  };
}

describe('Axion backend (e2e)', () => {
  let app: INestApplication<App>;
  let server: App;
  let token: string;
  let account: string;
  let agentId: string;
  const model = new FakeModel();

  beforeAll(async () => {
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
  });

  afterAll(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves health without a token and refuses /me without one', async () => {
    await request(server).get('/health').expect(200, { status: 'ok' });
    await request(server).get('/me').expect(401);
  });

  it('signs in with an SLH-DSA signature, once per challenge', async () => {
    const s = await signIn(server);
    const { body } = await request(server)
      .post('/auth/verify')
      .send({ nonce: s.nonce, signature: s.signature })
      .expect(200);
    token = body.accessToken;
    account = body.account;
    expect(account).toBe(s.account);
    const me = await request(server)
      .get('/me')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(me.body).toEqual({ address: s.account, publicKey: s.publicKey });
    await request(server)
      .post('/auth/verify')
      .send({ nonce: s.nonce, signature: s.signature })
      .expect(401);
  });

  it('refuses a signature from another key', async () => {
    const a = await signIn(server);
    const b = await signIn(server);
    await request(server)
      .post('/auth/verify')
      .send({ nonce: a.nonce, signature: b.signature })
      .expect(401);
  });

  it('refuses a model key aimed at a private network', async () => {
    const res = await request(server)
      .post('/llm/keys')
      .auth(token, { type: 'bearer' })
      .send({
        provider: 'openai-compatible',
        model: 'm',
        apiKey: 'sk-1234567890',
        baseUrl: 'https://10.0.0.1/v1',
      })
      .expect(422);
    expect(res.body.message).toMatch(/public host/);
  });

  it('creates, plans and starts a paper agent', async () => {
    const created = await request(server)
      .post('/agents')
      .auth(token, { type: 'bearer' })
      .send({
        name: 'trend',
        timeframe: '1h',
        config: {
          allocationUsd: 1000,
          dailyCapUsd: 300,
          maxSlippageBps: 100,
          expiresAt: now + 7 * 86_400_000,
          maxActionsPerHour: 4,
        },
      })
      .expect(201);
    agentId = created.body.id;
    expect(created.body.status).toBe('draft');

    await request(server)
      .post(`/agents/${agentId}/start`)
      .auth(token, { type: 'bearer' })
      .send({})
      .expect(409);

    model.reply(plan);
    const planned = await request(server)
      .post(`/agents/${agentId}/plan`)
      .auth(token, { type: 'bearer' })
      .send({})
      .expect(200);
    expect(planned.body.plan).toMatchObject({
      source: 'llm',
      strategy: 'ema_cross',
      model: 'deepseek/deepseek-chat',
    });

    await request(server)
      .post(`/agents/${agentId}/start`)
      .auth(token, { type: 'bearer' })
      .send({ mode: 'live' })
      .expect(409);
    const started = await request(server)
      .post(`/agents/${agentId}/start`)
      .auth(token, { type: 'bearer' })
      .send({})
      .expect(200);
    expect(started.body.status).toBe('active');
  });

  it('buys on the bar close through the policy gate', async () => {
    const trader = app.get(PaperTrader);
    await trader.lock.run(agentId, () => trader.step(agentId, now));

    const { body: positions } = await request(server)
      .get(`/agents/${agentId}/positions`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(positions).toHaveLength(1);
    expect(positions[0].costUsd).toBe(250);
    expect(positions[0].stop).toBeLessThan(positions[0].entryPrice);

    const { body: feed } = await request(server)
      .get(`/agents/${agentId}/decisions?limit=2`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(feed.items[0]).toMatchObject({ kind: 'entry', verdict: 'executed' });
    expect(feed.items[0].rationaleHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(feed.nextBefore).toBe(feed.items[1].id);

    // The same bar does not trade twice.
    await trader.lock.run(agentId, () => trader.step(agentId, now + 10_000));
    const again = await request(server)
      .get(`/agents/${agentId}/positions`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(again.body).toHaveLength(1);
  });

  it('sells at the stop, then waits for the signal to reset', async () => {
    const trader = app.get(PaperTrader);
    const { body: before } = await request(server)
      .get(`/agents/${agentId}/positions`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    priceOverride = before[0].stop - 1;
    await trader.lock.run(agentId, () => trader.step(agentId, now + 20_000));
    priceOverride = undefined;

    const { body: agent } = await request(server)
      .get(`/agents/${agentId}`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(agent.openPosition).toBeNull();
    expect(agent.stats.trades).toBe(1);
    expect(agent.stats.realizedPnlUsd).toBeLessThan(0);
    expect(agent.state.waitForReset).toBe(true);
    expect(agent.status).toBe('active');

    // The clock passes a close before the exchange publishes the bar: nothing happens.
    await trader.lock.run(agentId, () => trader.step(agentId, now + HOUR));
    // Next bar: the signal is still long, but the agent does not buy straight back in.
    bars = all;
    await trader.lock.run(agentId, () =>
      trader.step(agentId, now + HOUR + 5_000),
    );
    const { body: feed } = await request(server)
      .get(`/agents/${agentId}/decisions?limit=3`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(feed.items.map((d: { kind: string }) => d.kind)).toEqual([
      'skipped',
      'exit',
      'entry',
    ]);
  });

  it('keeps agents private to their owner', async () => {
    const s = await signIn(server);
    const { body } = await request(server)
      .post('/auth/verify')
      .send({ nonce: s.nonce, signature: s.signature })
      .expect(200);
    await request(server)
      .get(`/agents/${agentId}`)
      .auth(body.accessToken, { type: 'bearer' })
      .expect(404);
    await request(server)
      .post(`/agents/${agentId}/kill`)
      .auth(body.accessToken, { type: 'bearer' })
      .expect(404);
  });

  it('kill revokes the agent for good', async () => {
    const { body } = await request(server)
      .post(`/agents/${agentId}/kill`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(body.status).toBe('revoked');
    const { body: agent } = await request(server)
      .get(`/agents/${agentId}`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(agent.openPosition).toBeNull();
    expect(agent.stats.trades).toBe(1);
    await request(server)
      .post(`/agents/${agentId}/resume`)
      .auth(token, { type: 'bearer' })
      .expect(409);
  });
});
