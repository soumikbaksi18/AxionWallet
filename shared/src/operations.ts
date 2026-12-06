import { hashTypedData, type Address, type Hex } from "viem";
import { DOMAIN } from "./constants.js";
import { pqSign, pqVerify, type SignOptions } from "./keys.js";
import type { IntentDomain } from "./intent.js";

/**
 * The two other messages an Axion account accepts, besides intents. Both use the same
 * EIP-712 domain (chain + account) and the `intent` signing context; the typehash keeps
 * them apart from intents.
 */

/** One call the owner makes from the account: ENS edits, transfers, approvals. */
export type Call = { target: Address; value: bigint; data: Hex };

/** Owner-signed batch. Shares the owner's nonce with owner intents. */
export type OwnerCalls = { calls: Call[]; nonce: bigint; deadline: bigint };

/** Agent-signed note for `axion.lastAction`. With `pause`, the agent also sets its own status to paused. */
export type AgentReport = { agentNode: Hex; lastAction: string; pause: boolean; nonce: bigint };

export const OWNER_CALLS_TYPES = {
  OwnerCalls: [
    { name: "calls", type: "Call[]" },
    { name: "nonce", type: "uint64" },
    { name: "deadline", type: "uint64" },
  ],
  Call: [
    { name: "target", type: "address" },
    { name: "value", type: "uint256" },
    { name: "data", type: "bytes" },
  ],
} as const;

export const AGENT_REPORT_TYPES = {
  AgentReport: [
    { name: "agentNode", type: "bytes32" },
    { name: "lastAction", type: "string" },
    { name: "pause", type: "bool" },
    { name: "nonce", type: "uint64" },
  ],
} as const;

const eip712Domain = (d: IntentDomain) => ({
  name: DOMAIN.name,
  version: DOMAIN.version,
  chainId: d.chainId,
  verifyingContract: d.account,
});

export function ownerCallsDigest(op: OwnerCalls, domain: IntentDomain): Hex {
  return hashTypedData({ domain: eip712Domain(domain), types: OWNER_CALLS_TYPES, primaryType: "OwnerCalls", message: op });
}

export function agentReportDigest(report: AgentReport, domain: IntentDomain): Hex {
  return hashTypedData({ domain: eip712Domain(domain), types: AGENT_REPORT_TYPES, primaryType: "AgentReport", message: report });
}

export function signOwnerCalls(op: OwnerCalls, domain: IntentDomain, secretKey: Uint8Array, opts?: SignOptions): Hex {
  return pqSign(ownerCallsDigest(op, domain), secretKey, "intent", opts);
}

export function signAgentReport(report: AgentReport, domain: IntentDomain, secretKey: Uint8Array, opts?: SignOptions): Hex {
  return pqSign(agentReportDigest(report, domain), secretKey, "intent", opts);
}

export function verifyOwnerCalls(op: OwnerCalls, domain: IntentDomain, signature: Hex, publicKey: Hex): boolean {
  return pqVerify(signature, ownerCallsDigest(op, domain), publicKey, "intent");
}

export function verifyAgentReport(report: AgentReport, domain: IntentDomain, signature: Hex, publicKey: Hex): boolean {
  return pqVerify(signature, agentReportDigest(report, domain), publicKey, "intent");
}
