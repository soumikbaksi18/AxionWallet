import {
  AGENT_KEYS, CONSENT_MAX_SECONDS, consentDigest, decodeAccountProof, decodeAccounts,
  ENS_KEYS, erc1271Abi, nodeOf, resolverAbi,
} from "./dist/index.js";
import { createPublicClient, decodeFunctionResult, encodeFunctionData, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize, packetToBytes } from "viem/ens";
import { bytesToHex } from "viem";

const [raw, mode] = process.argv.slice(2);
if (!raw || (mode && mode !== "--status-only")) {
  throw new Error("Usage: node shared/check-ens-agent.mjs <agent.eth> [--status-only]");
}
const name = normalize(raw);
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
if (await client.getChainId() !== sepolia.id) throw new Error("Expected Sepolia");
const { number, timestamp } = await client.getBlock();
const node = nodeOf(name);
const universalResolver = sepolia.contracts.ensUniversalResolver.address;
const universalAbi = [{
  type: "function", name: "resolve", stateMutability: "view",
  inputs: [{ name: "name", type: "bytes" }, { name: "data", type: "bytes" }],
  outputs: [{ name: "result", type: "bytes" }, { name: "resolver", type: "address" }],
}];
const resolve = async (functionName, key) => {
  const data = encodeFunctionData({ abi: resolverAbi, functionName, args: [node, key] });
  const [result] = await client.readContract({
    address: universalResolver, abi: universalAbi, functionName: "resolve",
    args: [bytesToHex(packetToBytes(name)), data], blockNumber: number,
  });
  return decodeFunctionResult({ abi: resolverAbi, functionName, data: result });
};

const status = await resolve("text", ENS_KEYS.status);
if (!["active", "paused", "revoked"].includes(status)) throw new Error("No valid Axion status");
const evidence = { chainId: sepolia.id, name, block: number.toString(), universalResolver, status };
if (mode === "--status-only") {
  console.log(JSON.stringify(evidence, null, 2));
} else {
  const [context, endpoint, listing] = await Promise.all([
    resolve("text", AGENT_KEYS.context),
    resolve("text", AGENT_KEYS.endpoint("web")),
    resolve("data", AGENT_KEYS.accounts(sepolia.id)),
  ]);
  if (!context.trim()) throw new Error("No ENSIP-26 agent-context");
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Expected an HTTPS verifier URL");
  const accounts = decodeAccounts(listing);
  if (!accounts.length) throw new Error("No ENSIP-28 accounts");
  for (const account of accounts) {
    const proof = decodeAccountProof(await resolve("data", AGENT_KEYS.accountProof(sepolia.id, account)));
    if (!proof || proof.expiresAt <= timestamp || proof.expiresAt > timestamp + CONSENT_MAX_SECONDS) {
      throw new Error(`Missing or expired ENSIP-28 consent for ${account}`);
    }
    const digest = consentDigest({
      node, accountChainId: sepolia.id, account, expiresAt: proof.expiresAt,
    }, sepolia.id);
    const magic = await client.readContract({
      address: account, abi: erc1271Abi, functionName: "isValidSignature",
      args: [digest, proof.signature], blockNumber: number,
    });
    if (magic !== "0x1626ba7e") throw new Error(`Invalid ERC-1271 consent for ${account}`);
  }
  console.log(JSON.stringify({ ...evidence, context, endpoint: url.href, accounts }, null, 2));
}
