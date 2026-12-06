import { randomUUID } from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { A2A_VERSION, MCP_VERSION } from '@axion/shared';
import type { Request, Response } from 'express';
import type { Env } from '../config/env.js';
import { VerifyService } from './verify.service.js';

/**
 * Each agent's ENSIP-26 endpoints: an MCP server and an A2A agent, published in its ENS name as
 * `agent-endpoint[mcp]` and `agent-endpoint[a2a]`. Both are read-only and public. Every answer
 * is read from the chain when it is asked (the same lookup as the public verifier), so another
 * agent learns what the wallet itself enforces: who owns the agent, its post-quantum key, its
 * mandate, whether it may trade right now, and its audited score.
 */

type Lookup = Awaited<ReturnType<VerifyService['lookup']>>;
type AgentLookup = Extract<Lookup, { kind: 'agent' }>;

type Skill = {
  id: 'identity' | 'mandate' | 'status' | 'score';
  name: string;
  description: string;
  tags: string[];
  read: (a: AgentLookup) => unknown;
};

const SKILLS: Skill[] = [
  {
    id: 'identity',
    name: 'Identity',
    description:
      "Who the agent is: its owner and account, its SLH-DSA key, its model, its ERC-8004 entry (checked both ways), the accounts it operates with their signed consent, and how to pay it.",
    tags: ['ens', 'identity', 'erc-8004', 'ensip-25', 'ensip-28', 'ensip-31'],
    read: (a) => ({
      name: a.name,
      owner: a.agent.parentName,
      account: a.owner,
      ownedByAxionAccount: a.agent.ownedByAxionAccount,
      agentKey: { scheme: 'SLH-DSA-SHA2-128s', publicKey: a.agent.pqKey },
      ownerKey: a.account?.ownerKey
        ? { scheme: 'SLH-DSA-SHA2-128s', publicKey: a.account.ownerKey }
        : null,
      model: a.agent.model,
      description: a.agent.description,
      registry: a.agent.registry,
      accounts: a.agent.accounts,
      payTo: a.agent.payTo,
      payIn: a.agent.payIn?.label ?? null,
      endpoints: { web: a.agent.web, mcp: a.agent.mcp, a2a: a.agent.a2a },
    }),
  },
  {
    id: 'mandate',
    name: 'Mandate',
    description:
      'The limits in axion.policy that the agent’s account enforces on every trade: daily cap, allocation, tokens, pool, slippage, actions per hour and expiry.',
    tags: ['mandate', 'limits', 'uniswap-v4'],
    read: (a) => a.agent.mandate,
  },
  {
    id: 'status',
    name: 'Status',
    description:
      'Whether the agent may trade right now (axion.status: active, paused or revoked), its last reported action, and what it has spent today.',
    tags: ['status', 'kill-switch'],
    read: (a) => ({
      status: a.agent.status,
      mayTrade:
        a.agent.status === 'active' &&
        a.agent.ownedByAxionAccount &&
        !!a.agent.mandate &&
        !a.agent.mandate.expired,
      lastAction: a.agent.lastAction,
      ledger: a.agent.ledger,
      block: a.block,
    }),
  },
  {
    id: 'score',
    name: 'Audited score',
    description:
      'The agent’s final score from ScoreBond (anyone can re-run the scorer and challenge a wrong one), and the Uniswap v4 fee its account pays because of it.',
    tags: ['reputation', 'score', 'uniswap-v4-hook'],
    read: (a) => ({ record: a.agent.score, scoring: a.scoring }),
  },
];

const MCP_VERSIONS = new Set([MCP_VERSION, '2025-03-26']);

type JsonRpc = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

const rpcError = (id: JsonRpc['id'], code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});
const rpcResult = (id: JsonRpc['id'], result: unknown) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  result,
});

@Controller('agents/:name')
export class AgentProtocolsController {
  constructor(
    private readonly verifier: VerifyService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ---------------------------------------------------------------- MCP

  /** MCP over Streamable HTTP: one JSON response per request, no session, no stream. */
  @Public()
  @Post('mcp')
  async mcp(
    @Param('name') name: string,
    @Body() body: JsonRpc,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return rpcError(null, -32600, 'Send one JSON-RPC request');
    if (body.id === undefined) {
      // A notification (e.g. notifications/initialized): accepted, nothing to answer.
      res.status(202);
      return;
    }
    res.status(200);
    switch (body.method) {
      case 'initialize': {
        const asked = body.params?.protocolVersion;
        const agent = await this.agent(name);
        return rpcResult(body.id, {
          protocolVersion:
            typeof asked === 'string' && MCP_VERSIONS.has(asked)
              ? asked
              : MCP_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: {
            name: `axion-agent`,
            title: agent.name,
            version: '1.0.0',
          },
          instructions: `Read-only facts about the Axion trading agent ${agent.name}, read from Sepolia when you ask. Its account enforces the mandate on-chain; check "status" before relying on it.`,
        });
      }
      case 'ping':
        return rpcResult(body.id, {});
      case 'tools/list':
        await this.agent(name);
        return rpcResult(body.id, {
          tools: SKILLS.map((s) => ({
            name: `get_${s.id}`,
            title: s.name,
            description: s.description,
            inputSchema: { type: 'object', properties: {} },
            annotations: { readOnlyHint: true, openWorldHint: true },
          })),
        });
      case 'tools/call': {
        const raw = body.params?.name;
        const tool = typeof raw === 'string' ? raw : '';
        const skill = SKILLS.find((s) => `get_${s.id}` === tool);
        if (!skill) return rpcError(body.id, -32602, `Unknown tool: ${tool}`);
        try {
          const value = skill.read(await this.agent(name));
          return rpcResult(body.id, {
            content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
            structuredContent: { [skill.id]: value },
            isError: false,
          });
        } catch (e) {
          return rpcResult(body.id, {
            content: [{ type: 'text', text: (e as Error).message }],
            isError: true,
          });
        }
      }
      default:
        return rpcError(
          body.id,
          -32601,
          `Method not found: ${String(body.method)}`,
        );
    }
  }

  // ---------------------------------------------------------------- A2A

  /** The A2A Agent Card (v1.0), the URL published in `agent-endpoint[a2a]`. */
  @Public()
  @Get('.well-known/agent-card.json')
  async card(@Param('name') name: string, @Req() req: Request) {
    const agent = await this.agent(name);
    const base = this.baseUrl(req);
    return {
      name: agent.name,
      description:
        agent.agent.description ??
        `Axion trading agent ${agent.name}. Its limits and status live in its ENS name.`,
      supportedInterfaces: [
        {
          url: `${base}/agents/${encodeURIComponent(agent.name)}/a2a`,
          protocolBinding: 'JSONRPC',
          protocolVersion: A2A_VERSION,
        },
      ],
      version: '1.0.0',
      provider: { organization: 'Axion Wallet', url: base },
      documentationUrl: agent.agent.web ?? undefined,
      capabilities: { streaming: false, pushNotifications: false },
      defaultInputModes: ['text/plain', 'application/json'],
      defaultOutputModes: ['application/json', 'text/plain'],
      skills: SKILLS.map(({ id, name: skillName, description, tags }) => ({
        id,
        name: skillName,
        description,
        tags,
        examples: [`What is ${agent.name}'s ${id}?`],
      })),
    };
  }

  /**
   * A2A JSON-RPC. `SendMessage` (v1.0) and `message/send` (v0.3) both answer with one message:
   * the facts the question asks for (identity, mandate, status or score; all four when it names
   * none), as text and as structured data.
   */
  @Public()
  @Post('a2a')
  @HttpCode(200)
  async a2a(@Param('name') name: string, @Body() body: JsonRpc) {
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return rpcError(null, -32600, 'Send one JSON-RPC request');
    const v03 = body.method === 'message/send';
    if (body.method !== 'SendMessage' && !v03)
      return rpcError(
        body.id,
        -32601,
        `Method not found: ${String(body.method)}`,
      );
    const message = body.params?.message as
      | { parts?: { text?: string; kind?: string }[]; contextId?: string }
      | undefined;
    if (!message || !Array.isArray(message.parts))
      return rpcError(body.id, -32602, 'params.message.parts is required');
    const question = message.parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join(' ')
      .toLowerCase();

    const agent = await this.agent(name);
    const asked = SKILLS.filter(
      (s) =>
        question.includes(s.id) ||
        s.tags.some((t) => question.includes(t)) ||
        (s.id === 'mandate' && /limit|cap|allow/.test(question)) ||
        (s.id === 'score' && /fee|reputation|audit/.test(question)) ||
        (s.id === 'identity' &&
          /\bwho\b|owner|paid in|pay you|key|identity/.test(question)),
    );
    const skills = asked.length ? asked : SKILLS;
    const data = Object.fromEntries(skills.map((s) => [s.id, s.read(agent)]));
    const text = summary(agent, skills);
    const messageId = randomUUID();

    if (v03)
      return rpcResult(body.id, {
        kind: 'message',
        messageId,
        role: 'agent',
        contextId: message.contextId,
        parts: [
          { kind: 'text', text },
          { kind: 'data', data },
        ],
      });
    return rpcResult(body.id, {
      message: {
        messageId,
        role: 'ROLE_AGENT',
        contextId: message.contextId,
        parts: [{ text }, { data, mediaType: 'application/json' }],
      },
    });
  }

  // ---------------------------------------------------------------- helpers

  private async agent(name: string): Promise<AgentLookup> {
    const found = await this.verifier.lookup(name);
    if (found.kind !== 'agent')
      throw new NotFoundException(`${found.name} is not an agent`);
    return found;
  }

  /** PUBLIC_API_URL, else the URL this request came in on. */
  private baseUrl(req: Request): string {
    const configured = this.config.get('PUBLIC_API_URL', { infer: true });
    if (configured) return configured.replace(/\/$/, '');
    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol)
      .split(',')[0]
      .trim();
    return `${proto}://${req.get('host')}`;
  }
}

/** One line per answered skill, for agents that only read text. */
function summary(a: AgentLookup, skills: Skill[]): string {
  const lines: string[] = [];
  for (const s of skills) {
    if (s.id === 'identity')
      lines.push(
        `${a.name} is a trading agent of ${a.agent.parentName}, run by the Axion account ${a.owner}. Its key is SLH-DSA (post-quantum).${a.agent.payIn?.label ? ` It prefers to be paid in ${a.agent.payIn.label}.` : ''}`,
      );
    if (s.id === 'mandate') {
      const m = a.agent.mandate;
      lines.push(
        m
          ? `Mandate: up to $${m.dailyCapUsd} a day and $${m.allocationCapUsd} deployed, ${m.baseSymbol} ⇄ ${m.tokenSymbols.join('/')} only, ${m.maxSlippageBps / 100}% max slippage, ${m.maxActionsPerHour} actions an hour, ${m.expired ? 'expired' : `until ${new Date(m.expiresAt).toISOString()}`}.`
          : 'Mandate: none published, so its account will not let it trade.',
      );
    }
    if (s.id === 'status')
      lines.push(
        `Status: ${a.agent.status}${a.agent.lastAction ? `; last action: ${a.agent.lastAction}` : ''}.`,
      );
    if (s.id === 'score') {
      const sc = a.scoring;
      lines.push(
        sc?.final
          ? `Score: final, tier ${sc.tierName}; its account pays a ${sc.feePercent}% fee in the hooked Uniswap v4 pool.`
          : `Score: no final score yet${sc?.feePercent != null ? `; it pays the base ${sc.feePercent}% fee` : ''}.`,
      );
    }
  }
  return lines.join('\n');
}
