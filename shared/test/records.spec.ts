import { decodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import {
  agentNodeOf,
  agentSetupCalls,
  callFromJson,
  callToJson,
  decodeMandate,
  ensRegistryAbi,
  nodeOf,
  parseDeployment,
  poolIdOf,
  resolverAbi,
  statusCall,
  type Mandate,
} from "../src/index.js";

const ens = getAddress("0x00000000000000000000000000000000000000e5");
const resolver = getAddress("0x00000000000000000000000000000000000000f1");
const account: Address = getAddress("0x00000000000000000000000000000000000000aa");
const parentNode = nodeOf("alice.axion.eth");
const mandate: Mandate = {
  baseToken: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  tokens: ["0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14"],
  poolId: `0x${"11".repeat(32)}`,
  dailyCap: 50_000_000n,
  allocationCap: 250_000_000n,
  maxSlippageBps: 100,
  expiresAt: 1_800_000_000n,
  maxActionsPerHour: 6,
};

describe("agent records", () => {
  it("derives the same node as namehash", () => {
    expect(agentNodeOf(parentNode, "trader")).toBe(nodeOf("trader.alice.axion.eth"));
  });

  it("builds the setup batch: subname, key, mandate, status, model", () => {
    const publicKey = `0x${"ab".repeat(32)}` as Hex;
    const calls = agentSetupCalls({ ens, resolver, account, parentNode, label: "trader" }, { publicKey, mandate, model: { provider: "deepseek", model: "deepseek-chat" } });
    expect(calls.map((c) => c.target)).toEqual([ens, resolver, resolver, resolver, resolver]);

    const sub = decodeFunctionData({ abi: ensRegistryAbi, data: calls[0]!.data });
    expect(sub.functionName).toBe("setSubnodeRecord");
    expect(sub.args.slice(2, 4)).toEqual([account, resolver]);

    const node = nodeOf("trader.alice.axion.eth");
    const key = decodeFunctionData({ abi: resolverAbi, data: calls[1]!.data });
    expect(key.args).toEqual([node, "axion.pqkey", publicKey]);
    const policy = decodeFunctionData({ abi: resolverAbi, data: calls[2]!.data });
    expect(decodeMandate(policy.args[2] as Hex)).toEqual(mandate);
    expect(decodeFunctionData({ abi: resolverAbi, data: calls[3]!.data }).args).toEqual([node, "axion.status", "active"]);
    expect(decodeFunctionData({ abi: resolverAbi, data: calls[4]!.data }).args).toEqual([node, "axion.model", "deepseek:deepseek-chat"]);
  });

  it("round-trips calls through JSON", () => {
    const c = statusCall(resolver, nodeOf("trader.alice.axion.eth"), "paused");
    expect(callFromJson(JSON.parse(JSON.stringify(callToJson(c))))).toEqual(c);
  });
});

describe("parseDeployment", () => {
  const raw = {
    chainId: 31337,
    startBlock: 0,
    poolManager: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    usdc: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
    weth: "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9",
    oracle: "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707",
    oracleKind: "feed",
    ens: "0xa513E6E4b8f2a923D98304ec87F64353C4D5C853",
    rootName: "axion.eth",
    rootNode: nodeOf("axion.eth"),
    resolver: "0x8A791620dd6260079BF849Dc5567aDC3F2FdC318",
    implementation: "0x610178dA211FEF7D417bC0e6FeD39F05609AD788",
    factory: "0xB7f8BC63BbcaD18155201308C8f3540b07f84F5e",
    mintableTokens: true,
    currency0: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
    currency1: "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9",
    fee: 3000,
    tickSpacing: 60,
    hooks: "0x0000000000000000000000000000000000000000",
    poolId: "0x96f41c9a76727b1d85aefe68cfefc949d4d34923d2547d18b4e9e65f0587950f",
  };

  it("reads what the deploy script writes, and the pool id matches the key", () => {
    const d = parseDeployment(raw);
    expect(d.oracleKind).toBe("feed");
    expect(poolIdOf(d.poolKey)).toBe(d.poolId);
  });

  it("refuses a malformed file", () => {
    expect(() => parseDeployment({ ...raw, factory: "0x12" })).toThrow(/factory/);
  });
});
