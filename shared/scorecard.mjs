import { readFile } from "node:fs/promises";
import { collectScoreInputs, computeScore, scoreClient } from "./dist/index.js";
import { keccak256, stringToHex } from "viem";
import { normalize } from "viem/ens";

const [rawName, rawBlock, expected] = process.argv.slice(2);
if (!rawName || !/^[1-9]\d*$/.test(rawBlock ?? "") || (expected && !/^0x[0-9a-f]{64}$/.test(expected))) {
  throw new Error("Usage: node shared/scorecard.mjs <agent.eth> <end block> [expected digest]");
}
const rpc = process.env.SEPOLIA_RPC_URL;
if (!rpc) throw new Error("Set SEPOLIA_RPC_URL");
const deployment = JSON.parse(await readFile(new URL("../contracts/deployments/sepolia.json", import.meta.url)));
const client = scoreClient(rpc);
if (await client.getChainId() !== deployment.chainId) throw new Error("Expected Sepolia");
const name = normalize(rawName);
const end = BigInt(rawBlock);
const confirmations = 12;
if (await client.getBlockNumber() < end + BigInt(confirmations)) throw new Error("Scored block is not sufficiently confirmed");

const initial = await client.getBlock({ blockNumber: end });
const source = {
  client,
  ens: deployment.ens,
  oracle: deployment.oracle,
  startBlock: BigInt(deployment.startBlock),
  baseToken: deployment.usdc,
  token: deployment.weth,
  maxRange: 1_000n,
};
const input = await collectScoreInputs(source, name, end);
const start = await client.getBlock({ blockNumber: input.b0 });
if ((await client.getBlock({ blockNumber: end })).hash !== initial.hash) throw new Error("Chain reorganized during collection");

const byOrder = (a, b) => a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1;
const canonical = (value) => JSON.stringify(value, (_, item) => {
  if (typeof item === "bigint") return item.toString();
  if (item && typeof item === "object" && !Array.isArray(item)) {
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
  }
  return item;
});
const normalized = {
  ...input,
  trades: [...input.trades].sort(byOrder),
  prices: [...input.prices].sort(byOrder),
};
const score = computeScore(normalized);
const result = {
  schema: "axion-scorecard-1",
  name,
  chainId: deployment.chainId,
  deployment: "Sepolia test balances",
  confirmations,
  startBlock: { number: start.number, hash: start.hash },
  endBlock: { number: initial.number, hash: initial.hash },
  valuation: { oracle: deployment.oracle, baseToken: deployment.usdc, tradedToken: deployment.weth,
    method: "V1 last observed oracle price; use cost basis until a mark exists" },
  exclusions: ["local skips", "reverts without agent events", "fees excluded from v1 test-token P&L"],
  inputs: normalized,
  score,
};
const digest = keccak256(stringToHex(canonical(result)));
if (expected && digest !== expected) throw new Error(`Scorecard digest mismatch: ${digest}`);
console.log(JSON.stringify({ ...JSON.parse(canonical(result)), digest }, null, 2));
