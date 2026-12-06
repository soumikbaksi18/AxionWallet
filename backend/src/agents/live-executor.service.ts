import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  accountAbi,
  decisionReceiptDigest,
  type DecisionReceiptV1,
  intentToJson,
  type Intent,
  type Ledger,
  type RejectCode,
  rejectCodeFromId,
  signAgentReport,
  signIntent,
  type Verdict,
} from '@axion/shared';
import { type Address, type Hex, hexToBytes, keccak256, parseEventLogs, stringToHex } from 'viem';
import { describeRevert } from '../chain/chain.service.js';
import { ChainService } from '../chain/chain.service.js';
import {
  agentStatus,
  balances,
  ledgerOf,
  nonceOf,
  quote,
} from '../chain/chain-reads.js';
import { OracleFeeder } from '../chain/oracle-feeder.service.js';
import { PoolKeeper } from '../chain/pool-keeper.service.js';
import { type Secrets, SECRETS } from '../config/secrets.js';
import type { AgentRow } from '../db/schema.js';
import { openSecret } from '../llm/key-cipher.js';
import { gate, usdUnits, wethUnits } from '../risk/risk.js';

/** The sealed agent key is bound to its account and agent, like owners' LLM keys. */
export const agentKeyAad = (account: string, agentId: string) =>
  `${account}:${agentId}:agent-key`;

/** The contract caps lastAction at 280 bytes. */
const LAST_ACTION_BYTES = 280;

/** Cuts to `max` UTF-8 bytes without leaving half a character. */
const capBytes = (text: string, max: number) => {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  return new TextDecoder().decode(bytes.slice(0, max)).replace(/\uFFFD+$/, '');
};

export type LiveTrade =
  | {
      kind: 'executed';
      intent: Intent;
      tx: Hex;
      /** Token units actually paid and received. */
      paid: bigint;
      out: bigint;
      ledger: Ledger;
      nonce: bigint;
    }
  /** Refused before sending (off-chain gate, same policy) or by the contract (`tx` set). */
  | {
      kind: 'rejected';
      intent: Intent;
      code: RejectCode;
      checks?: Verdict['checks'];
      tx?: Hex;
      ledger: Ledger;
      nonce: bigint;
    }
  | { kind: 'failed'; message: string; intent?: Intent };

/**
 * Live trades for an agent with an ENS name: reads its ledger, nonce and status from the
 * account, quotes the on-chain oracle for the exact amount, runs the same gate as paper mode,
 * signs the intent with the agent's own SLH-DSA key and relays it to `execute`.
 */
@Injectable()
export class LiveExecutor {
  private readonly logger = new Logger(LiveExecutor.name);

  constructor(
    private readonly chain: ChainService,
    private readonly feeder: OracleFeeder,
    private readonly keeper: PoolKeeper,
    @Inject(SECRETS) private readonly secrets: Secrets,
  ) {}

  get enabled(): boolean {
    return this.chain.enabled;
  }

  secretKeyOf(agent: AgentRow): Uint8Array {
    if (!agent.agentSecret) throw new Error('This agent has no key');
    return hexToBytes(
      openSecret(
        agent.agentSecret,
        this.secrets.keyEncryptionKey,
        agentKeyAad(agent.account, agent.id),
      ) as Hex,
    );
  }

  /** On-chain ledger, nonce and status of a live agent, plus the account's balances. */
  async snapshot(agent: AgentRow) {
    const { deployment: d, client } = this.chain.require();
    const account = agent.account as Address;
    const node = agent.agentNode as Hex;
    const [ledger, nonce, status, bal] = await Promise.all([
      ledgerOf(client, account, node),
      nonceOf(client, account, node),
      agentStatus(client, d, node),
      balances(client, d, account),
    ]);
    return { ledger, nonce, status, balances: bal };
  }

  /**
   * Buys with `usd` of USDC or sells `qty` WETH, capped to what the account holds. Never
   * throws for a chain problem: a revert comes back as `failed`.
   */
  async swap(
    agent: AgentRow,
    p: {
      side: 'buy' | 'sell';
      usd: number;
      qty: number;
      price: number;
      rationale: string;
      now: number;
      inputAsOfMs?: number;
      /**
       * Send the intent even when the off-chain gate would refuse it, so the contract's own
       * verdict (a `Rejected` event) is recorded on-chain. Only the owner's test trade sets it.
       */
      force?: boolean;
    },
  ): Promise<LiveTrade> {
    let intent: Intent | undefined;
    try {
      const { deployment: d, client } = this.chain.require();
      await this.feeder.refresh().catch(() => undefined);
      await this.keeper.repeg().catch(() => undefined);
      const [snap, observedBlock] = await Promise.all([this.snapshot(agent), client.getBlockNumber()]);
      const buy = p.side === 'buy';
      const want = buy ? usdUnits(p.usd) : wethUnits(p.qty);
      const held = buy ? snap.balances.usdc : snap.balances.weth;
      const amountIn = want < held ? want : held;
      if (amountIn === 0n)
        return {
          kind: 'failed',
          message: `the account holds no ${buy ? 'USDC' : 'WETH'}`,
        };
      const [tokenIn, tokenOut] = buy ? [d.usdc, d.weth] : [d.weth, d.usdc];
      const oracleAmountOut = await quote(
        client,
        d,
        tokenIn,
        tokenOut,
        amountIn,
      );
      const gated = gate({
        ...p,
        config: agent.config,
        chain: { usdc: d.usdc, weth: d.weth, poolId: d.poolId },
        account: agent.account as Address,
        agentNode: agent.agentNode as Hex,
        ledger: snap.ledger,
        status: snap.status,
        nonce: snap.nonce,
        amountIn,
        oracleAmountOut,
      });
      intent = gated.intent;
      if (!gated.verdict.ok && !p.force)
        return {
          kind: 'rejected',
          intent,
          code: gated.verdict.code,
          checks: gated.verdict.checks,
          ledger: snap.ledger,
          nonce: snap.nonce,
        };
      const { rationaleHash: explanationHash, ...proposal } = intentToJson(intent);
      const plan = agent.plan;
      const receipt: DecisionReceiptV1 = {
        version: 1,
        chainId: d.chainId,
        account: agent.account as Address,
        proposal,
        decidedAtMs: p.now,
        inputAsOfMs: p.inputAsOfMs ?? null,
        planHash: plan ? keccak256(stringToHex(JSON.stringify(plan))) : null,
        strategy: plan?.strategy ?? null,
        model: plan?.model ?? null,
        source: p.force ? 'probe' : (plan?.source ?? 'unknown'),
        observedBlock: observedBlock.toString(),
        preflight: gated.verdict.ok ? 'allowed' : gated.verdict.code,
        explanationHash,
      };
      intent = { ...intent, rationaleHash: decisionReceiptDigest(receipt) };
      const { signature } = signIntent(
        intent,
        { chainId: d.chainId, account: agent.account as Address },
        this.secretKeyOf(agent),
      );
      const sent = await this.chain.send(
        {
          kind: 'agent-intent',
          account: agent.account,
          agentId: agent.id,
          request: { nonce: intent.nonce.toString(), side: p.side, decisionDigest: intent.rationaleHash, decisionReceipt: receipt },
        },
        {
          address: agent.account as Address,
          abi: accountAbi,
          functionName: 'execute',
          args: [intent, d.poolKey, signature],
        },
      );
      const after = await ledgerOf(
        client,
        agent.account as Address,
        agent.agentNode as Hex,
      );
      const [executed] = parseEventLogs({
        abi: accountAbi,
        logs: sent.receipt.logs,
        eventName: 'Executed',
      });
      if (executed)
        return {
          kind: 'executed',
          intent,
          tx: sent.hash,
          paid: executed.args.amountIn,
          out: executed.args.amountOut,
          ledger: after,
          nonce: intent.nonce + 1n,
        };
      const [rejected] = parseEventLogs({
        abi: accountAbi,
        logs: sent.receipt.logs,
        eventName: 'Rejected',
      });
      return {
        kind: 'rejected',
        intent,
        code:
          rejectCodeFromId(Number(rejected?.args.code ?? 0)) ?? 'STATUS_PAUSED',
        tx: sent.hash,
        ledger: after,
        nonce: intent.nonce + 1n,
      };
    } catch (e) {
      return { kind: 'failed', message: describeRevert(e).message, intent };
    }
  }

  /**
   * The agent's own report: writes `axion.lastAction` and, with `pause`, sets its status to
   * paused in ENS, so the contract refuses its intents until the owner resumes it.
   */
  async report(agent: AgentRow, lastAction: string, pause: boolean) {
    const { deployment: d, client } = this.chain.require();
    const account = agent.account as Address;
    const node = agent.agentNode as Hex;
    const text = capBytes(lastAction, LAST_ACTION_BYTES);
    const nonce = await nonceOf(client, account, node);
    const signature = signAgentReport(
      { agentNode: node, lastAction: text, pause, nonce },
      { chainId: d.chainId, account },
      this.secretKeyOf(agent),
    );
    const sent = await this.chain.send(
      {
        kind: 'agent-report',
        account: agent.account,
        agentId: agent.id,
        request: { pause, lastAction: text },
      },
      {
        address: account,
        abi: accountAbi,
        functionName: 'report',
        args: [node, text, pause, nonce, signature],
      },
    );
    this.logger.log(
      `Agent ${agent.id} reported (pause ${pause}): ${sent.hash}`,
    );
    return sent.hash;
  }
}
