"use client";

import {
  AGENT_KEYS,
  agentNodeOf,
  decodeAccountProof,
  decodeAccounts,
  erc7930,
  type Call,
  callFromJson,
  decodeMandate,
  ensRegistryAbi,
  nodeOf,
  ownerCallsDigest,
  resolverAbi,
} from "@axion/shared";
import { type Address, decodeFunctionData, formatUnits, type Hex, isAddressEqual, keccak256, stringToBytes, zeroAddress } from "viem";
import { signer } from "./signer";
import type { ChainConfig, PreparedBatch } from "./types";

export type CallLine = { record: string; value: string };

/**
 * Reads a batch the server asks the owner to sign and refuses anything outside an agent's
 * ENS records: every call must go to the ENS registry or the Axion resolver, for the agent's
 * own name under the owner's name. Returns what each call writes, for the owner to read.
 */
export function readAgentBatch(
  batch: PreparedBatch,
  ctx: { chain: ChainConfig; account: Address; ownerName: string; agentLabel: string },
): { calls: Call[]; lines: CallLine[] } {
  const d = ctx.chain.deployment;
  if (!d) throw new Error("No deployment");
  if (batch.chainId !== ctx.chain.chainId) throw new Error("The batch is for another chain");
  const parentNode = nodeOf(ctx.ownerName);
  const node = agentNodeOf(parentNode, ctx.agentLabel);
  const calls = batch.calls.map(callFromJson);
  const lines: CallLine[] = [];
  for (const c of calls) {
    if (c.value !== 0n) throw new Error("A call sends ETH");
    if (isAddressEqual(c.target, d.ens)) {
      const f = decodeFunctionData({ abi: ensRegistryAbi, data: c.data });
      if (f.functionName === "setSubnodeOwner") {
        // Burning the agent's own name: only to the zero address, never to someone else.
        const [parent, labelHash, owner] = f.args as [Hex, Hex, Address];
        if (parent !== parentNode || labelHash !== keccak256(stringToBytes(ctx.agentLabel))) throw new Error("The batch burns another name");
        if (!isAddressEqual(owner, zeroAddress)) throw new Error("The batch would give the agent's name to someone else");
        lines.push({ record: "name", value: `${ctx.agentLabel}.${ctx.ownerName} burned: given to nobody, so the agent can never sign again` });
        continue;
      }
      if (f.functionName !== "setSubnodeRecord") throw new Error(`Unexpected registry call ${f.functionName}`);
      const [parent, labelHash, owner, resolver] = f.args as [Hex, Hex, Address, Address, bigint];
      if (parent !== parentNode || labelHash !== keccak256(stringToBytes(ctx.agentLabel))) throw new Error("The batch creates another name");
      if (!isAddressEqual(owner, ctx.account) || !isAddressEqual(resolver, d.resolver)) throw new Error("The new name would not be yours");
      lines.push({ record: "name", value: `${ctx.agentLabel}.${ctx.ownerName}, owned by your account` });
      continue;
    }
    if (!isAddressEqual(c.target, d.resolver)) throw new Error(`A call goes to an unknown contract ${c.target}`);
    const f = decodeFunctionData({ abi: resolverAbi, data: c.data });
    if (f.args[0] !== node) throw new Error("A call edits another name's records");
    if (f.functionName === "setAddr") {
      if (!isAddressEqual(f.args[1], ctx.account)) throw new Error("The name would point at another address");
      lines.push({ record: "address", value: "your account: payments to this name arrive there" });
      continue;
    }
    const [, key, value] = f.args as [Hex, string, string];
    if (f.functionName === "setText") lines.push({ record: key, value });
    else if (f.functionName === "setData") {
      // Only the owner's own account may be listed as operated by the agent.
      if (key.startsWith("accounts[") && key !== AGENT_KEYS.accounts(ctx.chain.chainId) && key !== AGENT_KEYS.accountProof(ctx.chain.chainId, ctx.account)) {
        throw new Error("The batch lists an account that is not yours");
      }
      if (key === AGENT_KEYS.accounts(ctx.chain.chainId) && !decodeAccounts(value as Hex).every((a) => isAddressEqual(a, ctx.account))) {
        throw new Error("The batch lists an account that is not yours");
      }
      lines.push({ record: key, value: describeData(key, value as Hex, ctx) });
    }
    else throw new Error(`Unexpected resolver call ${f.functionName}`);
  }
  return { calls, lines };
}

function describeData(key: string, value: Hex, ctx: { chain: ChainConfig; account: Address }): string {
  const d = ctx.chain.deployment;
  if (key === AGENT_KEYS.paymentPreference && d) {
    return value.toLowerCase() === erc7930(ctx.chain.chainId, d.usdc) ? "USDC on this chain" : value;
  }
  if (key === AGENT_KEYS.accounts(ctx.chain.chainId)) return "your account, as the one this agent operates";
  if (key === AGENT_KEYS.accountProof(ctx.chain.chainId, ctx.account)) {
    const proof = decodeAccountProof(value);
    return proof ? `your account's signed consent, until ${new Date(Number(proof.expiresAt) * 1000).toLocaleDateString()}` : "consent";
  }
  if (key === "axion.policy") {
    const m = decodeMandate(value);
    const usd = (v: bigint) => `$${Number(formatUnits(v, 6)).toLocaleString()}`;
    return `${usd(m.dailyCap)}/day · ${usd(m.allocationCap)} allocation · ${m.maxSlippageBps / 100}% slippage · ${m.maxActionsPerHour}/h · until ${new Date(Number(m.expiresAt) * 1000).toLocaleDateString()}`;
  }
  if (key === "axion.pqkey") return value === "0x" ? "wiped: no agent key" : `${value.slice(0, 14)}…${value.slice(-8)}`;
  return value.length > 40 ? `${value.slice(0, 40)}…` : value;
}

/** Signs a checked batch. The digest is computed here, never taken from the server. */
export async function signBatch(batch: PreparedBatch, calls: Call[], account: Address, chainId: number) {
  const op = { calls, nonce: BigInt(batch.nonce), deadline: BigInt(batch.deadline) };
  const domain = { chainId, account };
  if (ownerCallsDigest(op, domain) !== batch.digest) throw new Error("The server's digest does not match the calls");
  const signature = await signer.ownerCalls(op, domain);
  return { nonce: batch.nonce, deadline: batch.deadline, signature };
}
