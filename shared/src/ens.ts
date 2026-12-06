import { namehash, normalize } from "viem/ens";
import type { Hex } from "viem";
import type { AgentStatus } from "./policy.js";

/** Text records on `<agent>.<user>.<root>` that make up an agent's permissions. */
export const ENS_KEYS = {
  /** Agent's SLH-DSA public key. Owner writes. */
  pqKey: "axion.pqkey",
  /** ABI-encoded Mandate (hex). Owner writes. */
  policy: "axion.policy",
  /** active | paused | revoked. Owner writes. */
  status: "axion.status",
  /** Which LLM drives the agent, as `provider:model`. Owner writes, so anyone can see it. */
  model: "axion.model",
  /** Short summary of the agent's last action. The only record the agent can write. */
  lastAction: "axion.lastAction",
  /** Final score. Only ScoreBond writes. */
  score: "axion.score",
} as const;

export type EnsKey = (typeof ENS_KEYS)[keyof typeof ENS_KEYS];

/** Who may write which record. The resolver enforces the same table. */
export const ENS_WRITERS: Record<EnsKey, "owner" | "agent" | "scoreBond"> = {
  "axion.pqkey": "owner",
  "axion.policy": "owner",
  "axion.status": "owner",
  "axion.model": "owner",
  "axion.lastAction": "agent",
  "axion.score": "scoreBond",
};

export const DEFAULT_ROOT = "axion.eth";
export const DEFAULT_AGENT_LABEL = "trader";

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function isValidLabel(label: string): boolean {
  return LABEL.test(label);
}

export function userName(label: string, root: string = DEFAULT_ROOT): string {
  if (!isValidLabel(label)) throw new Error("Names use a–z, 0–9 and inner hyphens, 1–63 characters");
  return normalize(`${label}.${root}`);
}

export function agentName(userLabel: string, root: string = DEFAULT_ROOT, agentLabel: string = DEFAULT_AGENT_LABEL): string {
  if (!isValidLabel(agentLabel)) throw new Error("Invalid agent label");
  return normalize(`${agentLabel}.${userName(userLabel, root)}`);
}

export function nodeOf(name: string): Hex {
  return namehash(normalize(name));
}

/** Anything other than an exact `active` or `revoked` reads as paused: unknown fails closed. */
export function parseStatus(text: string | null | undefined): AgentStatus {
  const v = text?.trim().toLowerCase();
  return v === "active" ? "active" : v === "revoked" ? "revoked" : "paused";
}

export type ModelRecord = { provider: string; model: string };

export function encodeModelRecord(m: ModelRecord): string {
  if (m.provider.includes(":")) throw new Error("Provider id cannot contain ':'");
  return `${m.provider}:${m.model}`;
}

export function parseModelRecord(text: string | null | undefined): ModelRecord | undefined {
  if (!text) return undefined;
  const i = text.indexOf(":");
  if (i <= 0 || i === text.length - 1) return undefined;
  return { provider: text.slice(0, i), model: text.slice(i + 1) };
}
