import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env.js';
import { AgentProtocolsController } from './agent-protocols.controller.js';
import type { VerifyService } from './verify.service.js';
import { rankFleet, scoreTier } from './verify.service.js';

const NAME = 'trader.alice.axion.eth';

/** What VerifyService.lookup returns for a live agent, trimmed to what the endpoints read. */
const agentLookup = {
  kind: 'agent',
  name: NAME,
  owner: '0x00000000000000000000000000000000000000a1',
  block: '123',
  account: { ownerKey: '0x' + '11'.repeat(32) },
  agent: {
    parentName: 'alice.axion.eth',
    ownedByAxionAccount: true,
    pqKey: '0x' + '22'.repeat(32),
    status: 'active',
    model: 'axion:rules',
    lastAction: 'bought $5 of WETH',
    description: 'Trading agent of alice.axion.eth.',
    registry: { agentId: '7', verified: true },
    accounts: [],
    payTo: '0x00000000000000000000000000000000000000a1',
    payIn: { label: 'USDC on Sepolia' },
    web: 'https://app.example/verify?name=' + NAME,
    mcp: null,
    a2a: null,
    score: null,
    mandate: {
      dailyCapUsd: 40,
      allocationCapUsd: 250,
      baseSymbol: 'USDC',
      tokenSymbols: ['WETH'],
      maxSlippageBps: 200,
      maxActionsPerHour: 6,
      expiresAt: Date.UTC(2030, 0, 1),
      expired: false,
    },
    ledger: null,
  },
  scoring: { final: { scoreId: '2' }, tierName: 'fair', feePercent: 0.15 },
};

function controller(found: unknown = agentLookup) {
  const verifier = { lookup: vi.fn().mockResolvedValue(found) } as unknown as VerifyService;
  const config = {
    get: (key: string) => (key === 'PUBLIC_API_URL' ? 'https://api.example' : undefined),
  } as unknown as ConfigService<Env, true>;
  return new AgentProtocolsController(verifier, config);
}

const res = () => {
  const r = { statusCode: 0, status: vi.fn((c: number) => ((r.statusCode = c), r)) };
  return r as unknown as Response & { statusCode: number };
};

describe('MCP endpoint', () => {
  it('initializes, lists four read-only tools and answers a call from the chain lookup', async () => {
    const c = controller();
    const init = (await c.mcp(NAME, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, res())) as any;
    expect(init.result.protocolVersion).toBe('2025-06-18');
    expect(init.result.capabilities.tools).toBeDefined();

    const list = (await c.mcp(NAME, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, res())) as any;
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'get_identity',
      'get_mandate',
      'get_status',
      'get_score',
    ]);

    const call = (await c.mcp(NAME, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_status' } }, res())) as any;
    expect(call.result.isError).toBe(false);
    expect(call.result.structuredContent.status).toMatchObject({ status: 'active', mayTrade: true });
    expect(JSON.parse(call.result.content[0].text).status).toBe('active');
  });

  it('accepts a notification with 202 and rejects unknown methods and tools', async () => {
    const c = controller();
    const r = res();
    expect(await c.mcp(NAME, { jsonrpc: '2.0', method: 'notifications/initialized' }, r)).toBeUndefined();
    expect(r.statusCode).toBe(202);
    expect(((await c.mcp(NAME, { jsonrpc: '2.0', id: 4, method: 'resources/list' }, res())) as any).error.code).toBe(-32601);
    expect(((await c.mcp(NAME, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'send_funds' } }, res())) as any).error.code).toBe(-32602);
  });

  it('refuses a name that is not an agent', async () => {
    const c = controller({ kind: 'account', name: 'alice.axion.eth' });
    await expect(c.mcp('alice.axion.eth', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, res())).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('A2A endpoint', () => {
  it('serves a v1.0 Agent Card whose interface is this agent’s JSON-RPC endpoint', async () => {
    const card = (await controller().card(NAME, {} as Request)) as any;
    expect(card).toMatchObject({ name: NAME, version: '1.0.0' });
    expect(card.supportedInterfaces[0]).toEqual({
      url: `https://api.example/agents/${NAME}/a2a`,
      protocolBinding: 'JSONRPC',
      protocolVersion: '1.0',
    });
    expect(card.skills.map((s: { id: string }) => s.id)).toEqual(['identity', 'mandate', 'status', 'score']);
    for (const s of card.skills) expect(s.tags.length).toBeGreaterThan(0);
  });

  it('answers SendMessage with only the facts asked for', async () => {
    const out = (await controller().a2a(NAME, {
      jsonrpc: '2.0',
      id: 9,
      method: 'SendMessage',
      params: { message: { messageId: 'm1', role: 'ROLE_USER', parts: [{ text: 'What are your limits?' }] } },
    })) as any;
    const msg = out.result.message;
    expect(msg.role).toBe('ROLE_AGENT');
    expect(Object.keys(msg.parts[1].data)).toEqual(['mandate']);
    expect(msg.parts[0].text).toContain('$40 a day');
  });

  it('answers a v0.3 message/send in the v0.3 shape', async () => {
    const out = (await controller().a2a(NAME, {
      jsonrpc: '2.0',
      id: 1,
      method: 'message/send',
      params: { message: { kind: 'message', messageId: 'm1', role: 'user', parts: [{ kind: 'text', text: 'fee?' }] } },
    })) as any;
    expect(out.result).toMatchObject({ kind: 'message', role: 'agent' });
    expect(out.result.parts[0].text).toContain('0.15% fee');
  });
});

describe('fleet ranking', () => {
  it('puts revoked agents last, then the best final score, then active before paused', () => {
    const score = (tier: number) => JSON.stringify({ v: 1, tier });
    const ranked = rankFleet([
      { name: 'trader.a', status: 'active' as const, score: null },
      { name: 'trader-2.a', status: 'active' as const, score: score(1) },
      { name: 'trader-3.a', status: 'revoked' as const, score: score(2) },
      { name: 'trader-4.a', status: 'paused' as const, score: null },
    ]);
    expect(ranked.map((a) => [a.rank, a.name, a.tier])).toEqual([
      [1, 'trader-2.a', 1],
      [2, 'trader.a', null],
      [3, 'trader-4.a', null],
      [4, 'trader-3.a', 2],
    ]);
    expect(scoreTier('not json')).toBe(-1);
  });
});
