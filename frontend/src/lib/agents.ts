"use client";

import type { Address } from "viem";
import { api } from "./api";
import { type CallLine, readAgentBatch, signBatch } from "./batch";
import type { Agent, AgentConfig, ChainConfig, PreparedBatch } from "./types";

/** What the UI needs to show a signature in progress and to check a batch first. */
export type SignContext = {
  chain: ChainConfig;
  account: Address;
  ownerName: string;
  /** Shows the decoded batch, then runs the signing with progress. */
  confirm: (lines: CallLine[], sign: () => Promise<void>) => Promise<void>;
};

export const DEFAULT_CONFIG = (now: number): AgentConfig => ({
  allocationUsd: 250,
  dailyCapUsd: 50,
  maxSlippageBps: 100,
  expiresAt: now + 7 * 86_400_000,
  maxActionsPerHour: 6,
});

export type RecordChange = { status?: "active" | "paused" | "revoked"; config?: Partial<AgentConfig> };

async function signed<T>(
  agent: Agent,
  ctx: SignContext,
  prepare: () => Promise<PreparedBatch>,
  apply: (s: { nonce: string; deadline: string; signature: `0x${string}` }) => Promise<T>,
): Promise<T> {
  const batch = await prepare();
  const { calls, lines } = readAgentBatch(batch, { chain: ctx.chain, account: ctx.account, ownerName: ctx.ownerName, agentLabel: agent.ensLabel });
  let result: T | undefined;
  await ctx.confirm(lines, async () => {
    const s = await signBatch(batch, calls, ctx.account, ctx.chain.chainId);
    result = await apply(s);
  });
  return result as T;
}

/** Creates the agent's ENS name and records with one owner signature, then trades live. */
export function goLive(agent: Agent, ctx: SignContext) {
  return signed(
    agent,
    ctx,
    () => api<PreparedBatch>(`/agents/${agent.id}/live/prepare`, { method: "POST" }),
    (s) => api<{ agent: Agent; tx: string }>(`/agents/${agent.id}/live/activate`, { body: s }),
  );
}

/** Pause, resume, kill or a new mandate. Paper agents change directly; live ones by signed ENS records. */
export async function changeAgent(agent: Agent, change: RecordChange, ctx: SignContext | null): Promise<Agent> {
  if (agent.mode === "live") {
    if (!ctx) throw new Error("Connect to the chain to change a live agent");
    const out = await signed(
      agent,
      ctx,
      () => api<PreparedBatch>(`/agents/${agent.id}/live/records/prepare`, { body: change }),
      (s) => api<{ agent: Agent }>(`/agents/${agent.id}/live/records`, { body: { change, ...s } }),
    );
    return out.agent;
  }
  if (change.config) return api<Agent>(`/agents/${agent.id}/mandate`, { method: "PATCH", body: change.config });
  const path = change.status === "paused" ? "pause" : change.status === "revoked" ? "kill" : agent.status === "paused" ? "resume" : "start";
  return api<Agent>(`/agents/${agent.id}/${path}`, { body: path === "start" ? { mode: "paper" } : {} });
}
