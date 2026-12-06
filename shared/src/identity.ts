import {
  concatHex,
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  hashTypedData,
  numberToHex,
  size,
  type Address,
  type Hex,
} from "viem";
import { resolverAbi } from "./abi.js";
import { pqSign, pqVerify, type SignOptions } from "./keys.js";
import type { Call } from "./operations.js";

/**
 * The ENS records that make an agent's name an identity others can find, verify and pay,
 * each in the form its ENSIP defines:
 * - ENSIP-25: `agent-registration[<registry>][<agentId>]` links the name to its entry in an
 *   on-chain agent registry (ERC-8004);
 * - ENSIP-26: `agent-context` says what the agent is, `agent-endpoint[<protocol>]` how to reach it;
 * - ENSIP-28: `accounts[<chainId>]` lists the accounts the agent operates, each with a proof
 *   that the account agreed;
 * - ENSIP-31: `payment-preference` lists the assets and chains it prefers to be paid in.
 * The name's owner (the Axion account) writes all of them.
 */
export const AGENT_KEYS = {
  description: "description",
  context: "agent-context",
  endpoint: (protocol: "web" | "mcp" | "a2a") => `agent-endpoint[${protocol}]`,
  registration: (registry: Hex, agentId: string | bigint) => `agent-registration[${registry}][${agentId}]`,
  paymentPreference: "payment-preference",
  accounts: (chainId: number) => `accounts[${chainId}]`,
  accountProof: (chainId: number, account: Address) => `accounts[${chainId}][${account.toLowerCase()}]`,
} as const;

/** ERC-8004 Identity Registry, by chain. Chains without one skip the registry link. */
export const IDENTITY_REGISTRY: Record<number, Address> = {
  1: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
  11155111: "0x8004A818BFB912233c491871b3d84c89A494BD9e",
};

/**
 * ERC-7930 interoperable address (version 1) on an EVM chain: version, chain type (EIP-155),
 * the chain id in as few bytes as it needs, then the address. Without an address it names the
 * chain itself, which ENSIP-31 uses for the chain's native asset.
 */
export function erc7930(chainId: number, address?: Address): Hex {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("Invalid chain id");
  const chain = numberToHex(chainId);
  const chainRef = (chain.length % 2 ? `0x0${chain.slice(2)}` : chain) as Hex;
  return concatHex([
    "0x0001",
    "0x0000",
    numberToHex(size(chainRef), { size: 1 }),
    chainRef,
    address ? "0x14" : "0x00",
    address ? (address.toLowerCase() as Hex) : "0x",
  ]);
}

// ---------------------------------------------------------------- ENSIP-28 consent

/** An account's agreement to be listed under a name, until `expiresAt` (Unix seconds). */
export type Consent = { node: Hex; accountChainId: number; account: Address; expiresAt: bigint };

export const CONSENT_MAX_SECONDS = 2n * 365n * 86_400n;

/** EIP-712 digest of ENSIP-28. `recordsChainId` is the chain the name's records are on. */
export function consentDigest(c: Consent, recordsChainId: number): Hex {
  return hashTypedData({
    domain: { name: "ENS Name Owned Accounts", version: "1", chainId: recordsChainId },
    types: {
      Consent: [
        { name: "node", type: "bytes32" },
        { name: "accountChainId", type: "uint256" },
        { name: "account", type: "address" },
        { name: "expiresAt", type: "uint256" },
      ],
    },
    primaryType: "Consent",
    message: { node: c.node, accountChainId: BigInt(c.accountChainId), account: c.account, expiresAt: c.expiresAt },
  });
}

/**
 * The owner's SLH-DSA signature that the account's ERC-1271 `isValidSignature` accepts for
 * this consent. An Axion account has no ECDSA key, so this is the only way it can consent.
 */
export function signConsent(c: Consent, recordsChainId: number, secretKey: Uint8Array, opts?: SignOptions): Hex {
  return pqSign(consentDigest(c, recordsChainId), secretKey, "erc1271", opts);
}

export function verifyConsent(c: Consent, recordsChainId: number, signature: Hex, ownerKey: Hex): boolean {
  return pqVerify(signature, consentDigest(c, recordsChainId), ownerKey, "erc1271");
}

const PROOF = [{ type: "uint256" }, { type: "bytes" }] as const;

export function decodeAccounts(value: Hex): Address[] {
  const n = size(value);
  if (n === 0 || n % 32 !== 0) return [];
  return decodeAbiParameters(Array.from({ length: n / 32 }, () => ({ type: "address" as const })), value) as Address[];
}

export function decodeAccountProof(value: Hex): { expiresAt: bigint; signature: Hex } | null {
  try {
    const [expiresAt, signature] = decodeAbiParameters(PROOF, value);
    return expiresAt === 0n || signature === "0x" ? null : { expiresAt, signature };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- ERC-8004 registration file

export type RegistrationFile = {
  type: string;
  name: string;
  description: string;
  services: { name: string; endpoint: string; version?: string }[];
  active: boolean;
};

/** The agent's ERC-8004 registration file. Its ENS service is the claim ENSIP-25 checks. */
export function registrationFile(p: {
  ensName: string;
  description: string;
  web?: string;
  mcp?: string;
  a2a?: string;
}): RegistrationFile {
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: p.ensName,
    description: p.description,
    services: [
      { name: "ENS", endpoint: p.ensName },
      ...(p.web ? [{ name: "web", endpoint: p.web }] : []),
      ...(p.mcp ? [{ name: "MCP", endpoint: p.mcp, version: MCP_VERSION }] : []),
      ...(p.a2a ? [{ name: "A2A", endpoint: p.a2a, version: A2A_VERSION }] : []),
    ],
    active: true,
  };
}

/** The MCP revision the agent's server speaks (Streamable HTTP, one JSON response per request). */
export const MCP_VERSION = "2025-06-18";
/** The A2A protocol version of the agent's Agent Card and JSON-RPC binding. */
export const A2A_VERSION = "1.0";

/**
 * Where an agent can be reached by other agents, under a public API base URL: its MCP server,
 * and its A2A Agent Card (whose `supportedInterfaces` names the JSON-RPC endpoint).
 */
export function agentEndpoints(apiBase: string, agentName: string): { mcp: string; a2a: string } {
  const base = apiBase.replace(/\/$/, "");
  const name = encodeURIComponent(agentName);
  return { mcp: `${base}/agents/${name}/mcp`, a2a: `${base}/agents/${name}/.well-known/agent-card.json` };
}

/** Kept on-chain as a data URI, so the entry does not depend on any server staying up. */
export function registrationUri(file: RegistrationFile): string {
  const bytes = new TextEncoder().encode(JSON.stringify(file));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:application/json;base64,${btoa(binary)}`;
}

export function parseRegistrationUri(uri: string): RegistrationFile | null {
  const prefix = "data:application/json;base64,";
  if (!uri.startsWith(prefix)) return null;
  try {
    const binary = atob(uri.slice(prefix.length));
    const j = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)))) as RegistrationFile;
    return Array.isArray(j.services) ? j : null;
  } catch {
    return null;
  }
}

export function ensServiceOf(file: RegistrationFile | null): string | null {
  const s = file?.services.find((x) => typeof x?.name === "string" && x.name.toUpperCase() === "ENS");
  return typeof s?.endpoint === "string" ? s.endpoint.toLowerCase() : null;
}

// ---------------------------------------------------------------- agent-context

/** `agent-context` as compact JSON: what the agent is and where its registry entry lives. */
export type AgentContext = {
  kind: "axion-trading-agent";
  owner: string;
  does: string;
  /** ERC-8004 entry, as `<CAIP-10 registry>` and the agent id. */
  erc8004?: { registry: string; agentId: string };
};

export function parseAgentContext(text: string | null | undefined): AgentContext | null {
  if (!text) return null;
  try {
    const j = JSON.parse(text) as AgentContext;
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- calls

/** What `agentSetupCalls` publishes about the agent besides its key, mandate and status. */
export type AgentProfile = {
  description?: string;
  context?: AgentContext;
  /** Public page for the agent (`agent-endpoint[web]`). */
  web?: string;
  /** Its MCP server (`agent-endpoint[mcp]`). */
  mcp?: string;
  /** Its A2A Agent Card (`agent-endpoint[a2a]`). */
  a2a?: string;
  /** Tokens it prefers to be paid in, most preferred chain first for the same asset. */
  payIn?: { chainId: number; token?: Address }[];
  /** Its ERC-8004 entry: confirmed from the name's side by `agent-registration[..][..]`. */
  registration?: { chainId: number; registry: Address; agentId: string };
  /** The account it operates, with that account's signed consent. */
  consent?: { chainId: number; account: Address; expiresAt: bigint; signature: Hex };
};

export function profileCalls(resolver: Address, node: Hex, p: AgentProfile): Call[] {
  const call = (functionName: "setText" | "setData", key: string, value: string): Call => ({
    target: resolver,
    value: 0n,
    data: encodeFunctionData({ abi: resolverAbi, functionName, args: [node, key, value as Hex] }),
  });
  const calls: Call[] = [];
  if (p.description) calls.push(call("setText", AGENT_KEYS.description, p.description));
  if (p.context) calls.push(call("setText", AGENT_KEYS.context, JSON.stringify(p.context)));
  if (p.web) calls.push(call("setText", AGENT_KEYS.endpoint("web"), p.web));
  if (p.mcp) calls.push(call("setText", AGENT_KEYS.endpoint("mcp"), p.mcp));
  if (p.a2a) calls.push(call("setText", AGENT_KEYS.endpoint("a2a"), p.a2a));
  if (p.payIn?.length) {
    calls.push(call("setData", AGENT_KEYS.paymentPreference, concatHex(p.payIn.map((a) => erc7930(a.chainId, a.token)))));
  }
  if (p.registration) {
    const r = p.registration;
    calls.push(call("setText", AGENT_KEYS.registration(erc7930(r.chainId, r.registry), r.agentId), "1"));
  }
  if (p.consent) {
    const c = p.consent;
    calls.push(call("setData", AGENT_KEYS.accounts(c.chainId), encodeAbiParameters([{ type: "address" }], [c.account])));
    calls.push(call("setData", AGENT_KEYS.accountProof(c.chainId, c.account), encodeAbiParameters(PROOF, [c.expiresAt, c.signature])));
  }
  return calls;
}
