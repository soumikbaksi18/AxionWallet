import { decodeFunctionData, keccak256, stringToBytes, zeroAddress, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { ensRegistryAbi, resolverAbi } from "../src/abi.js";
import { AGENT_KEYS, agentEndpoints, profileCalls, registrationFile } from "../src/identity.js";
import { burnAgentCalls } from "../src/records.js";

const ens = "0x00000000000000000000000000000000000000e1";
const resolver = "0x00000000000000000000000000000000000000e2";
const parentNode = `0x${"11".repeat(32)}` as Hex;
const agentNode = `0x${"22".repeat(32)}` as Hex;

describe("agent endpoints", () => {
  it("puts the MCP server and the A2A Agent Card under the API, URL-encoded", () => {
    expect(agentEndpoints("https://api.example/", "trader.alice.axion.eth")).toEqual({
      mcp: "https://api.example/agents/trader.alice.axion.eth/mcp",
      a2a: "https://api.example/agents/trader.alice.axion.eth/.well-known/agent-card.json",
    });
  });

  it("writes agent-endpoint[mcp] and [a2a] and lists both in the ERC-8004 file", () => {
    const calls = profileCalls(resolver, agentNode, { mcp: "https://m", a2a: "https://a" });
    const written = calls.map((c) => decodeFunctionData({ abi: resolverAbi, data: c.data }).args.slice(1));
    expect(written).toEqual([
      [AGENT_KEYS.endpoint("mcp"), "https://m"],
      [AGENT_KEYS.endpoint("a2a"), "https://a"],
    ]);
    const file = registrationFile({ ensName: "t.a.axion.eth", description: "d", mcp: "https://m", a2a: "https://a" });
    expect(file.services.map((s) => s.name)).toEqual(["ENS", "MCP", "A2A"]);
  });
});

describe("burnAgentCalls", () => {
  it("revokes, wipes the key, then gives the subname to the zero address", () => {
    const calls = burnAgentCalls({ ens, resolver, parentNode, label: "trader-2", agentNode });
    expect(calls.map((c) => c.target)).toEqual([resolver, resolver, ens]);
    const [status, key, burnCall] = calls as [(typeof calls)[0], (typeof calls)[0], (typeof calls)[0]];
    expect(decodeFunctionData({ abi: resolverAbi, data: status.data }).args).toEqual([agentNode, "axion.status", "revoked"]);
    expect(decodeFunctionData({ abi: resolverAbi, data: key.data }).args).toEqual([agentNode, "axion.pqkey", "0x"]);
    const burn = decodeFunctionData({ abi: ensRegistryAbi, data: burnCall.data });
    expect(burn.functionName).toBe("setSubnodeOwner");
    expect(burn.args).toEqual([parentNode, keccak256(stringToBytes("trader-2")), zeroAddress]);
  });
});
