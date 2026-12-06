import { SIGNING_CONTEXT, scoreClient } from "@axion/shared";
import { type Address, type Hex, getAddress, isAddressEqual, stringToHex } from "viem";
import { lastSignIn } from "@/lib/session";
import type { ChainConfig } from "@/lib/types";

/** What a read-only call to the chain said about one key-generation step. */
export type ChainCheck = { ok: boolean; detail: string; href?: string };

const EXPLORERS: Record<number, string> = { 11155111: "https://sepolia.etherscan.io" };

const factoryAbi = [
  {
    type: "function",
    name: "predict",
    stateMutability: "view",
    inputs: [{ name: "publicKey", type: "bytes32" }],
    outputs: [{ type: "address" }],
  },
] as const;

const verifierAbi = [
  {
    type: "function",
    name: "verify",
    stateMutability: "view",
    inputs: [
      { name: "publicKey", type: "bytes32" },
      { name: "ctx", type: "bytes" },
      { name: "message", type: "bytes" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

function client(config: ChainConfig) {
  const rpc = config.deployment?.publicRpcUrl;
  if (!rpc) throw new Error("This network has no public RPC configured, so the page cannot ask the chain itself.");
  return scoreClient(rpc);
}

function contractLink(config: ChainConfig, address: Address): string | undefined {
  const explorer = EXPLORERS[config.chainId];
  return explorer ? `${explorer}/address/${address}#readContract` : undefined;
}

/**
 * Asks AxionFactory on-chain which account this public key gets. The browser computed the same
 * address offline with CREATE2; the two must match.
 */
export async function checkAccountAddress(config: ChainConfig, publicKey: Hex, expected: Address): Promise<ChainCheck> {
  const onChain = await client(config).readContract({
    address: config.factory,
    abi: factoryAbi,
    functionName: "predict",
    args: [publicKey],
  });
  const ok = isAddressEqual(onChain, expected);
  return {
    ok,
    detail: ok
      ? `AxionFactory.predict(publicKey) on-chain returns ${getAddress(onChain)}, the address this browser computed.`
      : `AxionFactory.predict returned ${getAddress(onChain)}, but this browser computed ${getAddress(expected)}.`,
    href: contractLink(config, config.factory),
  };
}

/**
 * Sends the sign-in signature to the SLH-DSA verifier contract on-chain (a read-only call, no
 * gas). It is the same contract every Axion account calls to check its owner's signatures.
 */
export async function checkSignIn(config: ChainConfig): Promise<ChainCheck> {
  const verifier = config.deployment?.verifier;
  if (!verifier) throw new Error("This network has no verifier in its deployment.");
  const proof = lastSignIn();
  if (!proof) throw new Error("No sign-in signature in this session.");
  const valid = await client(config).readContract({
    address: verifier,
    abi: verifierAbi,
    functionName: "verify",
    args: [proof.publicKey, stringToHex(SIGNING_CONTEXT.auth), stringToHex(proof.message), proof.signature],
  });
  return {
    ok: valid,
    detail: valid
      ? `SlhDsaVerifier.verify returned true on-chain for this ${(proof.signature.length - 2) / 2}-byte signature.`
      : "SlhDsaVerifier.verify returned false for this signature.",
    href: contractLink(config, verifier),
  };
}
