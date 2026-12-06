import { encodeFunctionData, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { ensRegistryAbi, resolverAbi } from "./abi.js";
import { encodeModelRecord, ENS_KEYS, type ModelRecord } from "./ens.js";
import { type AgentProfile, profileCalls } from "./identity.js";
import { encodeMandate, type Mandate } from "./mandate.js";
import type { Call } from "./operations.js";
import type { AgentStatus } from "./policy.js";

/**
 * Owner calls that edit an agent's ENS records. The owner signs them as one OwnerCalls batch;
 * the account then makes each call itself, so the account (the name's owner) is the writer
 * the resolver checks.
 */

export type AgentRecords = {
  ens: Address;
  resolver: Address;
  account: Address;
  /** The account's own name, e.g. alice.axion.eth. */
  parentNode: Hex;
  /** e.g. `trader`, giving trader.alice.axion.eth. */
  label: string;
};

export function agentNodeOf(parentNode: Hex, label: string): Hex {
  return keccak256(`${parentNode}${keccak256(stringToBytes(label)).slice(2)}` as Hex);
}

const setText = (resolver: Address, node: Hex, key: string, value: string): Call => ({
  target: resolver,
  value: 0n,
  data: encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [node, key, value] }),
});

const setData = (resolver: Address, node: Hex, key: string, value: Hex): Call => ({
  target: resolver,
  value: 0n,
  data: encodeFunctionData({ abi: resolverAbi, functionName: "setData", args: [node, key, value] }),
});

/**
 * Creates `<label>.<parent>` owned by the account and writes key, mandate, status and model.
 * The name's address is set to the account, so paying the agent's name pays the account it
 * trades from. The profile (see identity.ts) is written only where given.
 */
export function agentSetupCalls(
  r: AgentRecords,
  p: { publicKey: Hex; mandate: Mandate; model: ModelRecord; status?: AgentStatus; profile?: AgentProfile },
): Call[] {
  const node = agentNodeOf(r.parentNode, r.label);
  return [
    {
      target: r.ens,
      value: 0n,
      data: encodeFunctionData({
        abi: ensRegistryAbi,
        functionName: "setSubnodeRecord",
        args: [r.parentNode, keccak256(stringToBytes(r.label)), r.account, r.resolver, 0n],
      }),
    },
    setData(r.resolver, node, ENS_KEYS.pqKey, p.publicKey),
    setData(r.resolver, node, ENS_KEYS.policy, encodeMandate(p.mandate)),
    setText(r.resolver, node, ENS_KEYS.status, p.status ?? "active"),
    setText(r.resolver, node, ENS_KEYS.model, encodeModelRecord(p.model)),
    {
      target: r.resolver,
      value: 0n,
      data: encodeFunctionData({ abi: resolverAbi, functionName: "setAddr", args: [node, r.account] }),
    },
    ...(p.profile ? profileCalls(r.resolver, node, p.profile) : []),
  ];
}

export function statusCall(resolver: Address, agentNode: Hex, status: AgentStatus): Call {
  return setText(resolver, agentNode, ENS_KEYS.status, status);
}

export function policyCall(resolver: Address, agentNode: Hex, mandate: Mandate): Call {
  return setData(resolver, agentNode, ENS_KEYS.policy, encodeMandate(mandate));
}

/** JSON form of a call (bigint value as a decimal string), for the API. */
export type CallJson = { target: Address; value: string; data: Hex };
export const callToJson = (c: Call): CallJson => ({ ...c, value: c.value.toString() });
export const callFromJson = (c: CallJson): Call => ({ ...c, value: BigInt(c.value) });
