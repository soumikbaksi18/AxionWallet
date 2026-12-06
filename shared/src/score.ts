import {
  createPublicClient,
  encodeFunctionData,
  getAddress,
  http,
  keccak256,
  parseAbiItem,
  stringToBytes,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { erc20Abi, scoreBondAbi } from "./abi.js";
import { nodeOf } from "./ens.js";
import { rejectCodeFromId } from "./policy.js";
import type { Call } from "./operations.js";

/**
 * The Axion scorer, version 1. It turns an agent's on-chain history into one score.
 *
 * Everything it reads is public chain data: the agent's `Executed` and `Rejected` events, the
 * receipts of those transactions, and the oracle's `PriceSet` events. All arithmetic is on
 * integers, so two people who run it over the same block range get the same payload, byte for
 * byte. ScoreBond stores the hash of that payload; a posted score that differs from what this
 * code produces is wrong and can be challenged.
 *
 * Rules (changing any of them needs a new SCORE_VERSION):
 * - Range: b0 is the block where the agent's ENS name was created; b1 is chosen by the poster.
 * - A buy spends the base token (USDC); a sell receives it. Cost basis is the average cost.
 * - Realized PnL is summed over sells: proceeds minus the cost of what was sold. A sell that
 *   brings in more than its cost is a win.
 * - Equity = realized PnL + (position at the oracle price - its cost). It is sampled after
 *   every trade, every SAMPLE_BLOCKS blocks from b0, and at b1, using the last oracle price at
 *   or before the sample. Before the first oracle price a position is valued at cost.
 * - Max drawdown is the largest fall of equity from its running peak (which starts at 0), as
 *   basis points of the most base token the agent ever had deployed.
 * - `pnl` in the payload is the equity at b1, so it includes the open position.
 */
export const SCORE_VERSION = 1;
export const SAMPLE_BLOCKS = 300n;

/** Fee tiers AxionAgentHook charges, in hundredths of a bip. Index = tier. */
export const TIER_FEES = [3000, 1500, 500] as const;
export const TIER_NAMES = ["low", "fair", "high"] as const;

export type ScoreTrade = {
  block: bigint;
  logIndex: number;
  tx: Hex;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  amountOut: bigint;
};

/** An oracle update for the traded token: USD per whole token, 18 decimals. */
export type ScorePrice = { block: bigint; logIndex: number; usdPrice: bigint };

export type ScoreInputs = {
  agent: Hex;
  account: Address;
  b0: bigint;
  b1: bigint;
  baseToken: Address;
  /** Decimals of the base token (6 for USDC) and of the traded token (18 for WETH). */
  baseDecimals: number;
  tokenDecimals: number;
  trades: ScoreTrade[];
  rejections: number;
  /** Gas used by every transaction that carried one of the agent's events. */
  gasUsed: bigint;
  prices: ScorePrice[];
  evidence?: {
    rejectionsByCode: Record<string, number>;
    feesWei: bigint;
    transactionHashes: Hex[];
  };
};

export type Score = {
  version: number;
  agent: Hex;
  account: Address;
  b0: bigint;
  b1: bigint;
  /** 0 low, 1 fair, 2 high. */
  tier: number;
  trades: number;
  sells: number;
  wins: number;
  /** Base-token units (6 decimals for USDC). */
  pnl: bigint;
  realized: bigint;
  drawdownBps: number;
  rejections: number;
  gasUsed: bigint;
  /** The canonical text ScoreBond hashes and ENS stores. */
  payload: string;
  scoreHash: Hex;
};

const order = (a: { block: bigint; logIndex: number }, b: { block: bigint; logIndex: number }) =>
  a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1;

/** Signed fixed-point text, e.g. -12345n with 6 decimals → "-0.012345". */
export function formatUnitsExact(value: bigint, decimals: number): string {
  const neg = value < 0n;
  const abs = (neg ? -value : value).toString().padStart(decimals + 1, "0");
  return `${neg ? "-" : ""}${abs.slice(0, abs.length - decimals)}.${abs.slice(abs.length - decimals)}`;
}

/** Pure: the score for a set of inputs. */
export function computeScore(inputs: ScoreInputs): Score {
  const { b0, b1 } = inputs;
  if (b1 <= b0) throw new Error("b1 must be after b0");
  const base = getAddress(inputs.baseToken);
  const trades = inputs.trades.filter((t) => t.block >= b0 && t.block <= b1).sort(order);
  const prices = [...inputs.prices].filter((p) => p.block <= b1).sort(order);
  // Raw token units × usdPrice / priceScale = base-token units.
  const priceScale = 10n ** BigInt(18 + inputs.tokenDecimals - inputs.baseDecimals);

  let position = 0n;
  let cost = 0n;
  let realized = 0n;
  let sells = 0;
  let wins = 0;
  let maxDeployed = 0n;
  let peak = 0n;
  let drawdown = 0n;
  let priceIndex = -1;

  const equityAt = (at: { block: bigint; logIndex: number }): bigint => {
    while (priceIndex + 1 < prices.length && order(prices[priceIndex + 1]!, at) <= 0) priceIndex++;
    const unrealized = priceIndex < 0 ? 0n : (position * prices[priceIndex]!.usdPrice) / priceScale - cost;
    return realized + unrealized;
  };
  const sample = (at: { block: bigint; logIndex: number }) => {
    const equity = equityAt(at);
    if (equity > peak) peak = equity;
    if (peak - equity > drawdown) drawdown = peak - equity;
    return equity;
  };
  const END_OF_BLOCK = Number.MAX_SAFE_INTEGER;

  let nextSample = b0 + SAMPLE_BLOCKS;
  for (const t of trades) {
    for (; nextSample < t.block; nextSample += SAMPLE_BLOCKS) sample({ block: nextSample, logIndex: END_OF_BLOCK });
    if (getAddress(t.tokenIn) === base) {
      position += t.amountOut;
      cost += t.amountIn;
      if (cost > maxDeployed) maxDeployed = cost;
    } else if (getAddress(t.tokenOut) === base) {
      const sold = t.amountIn < position ? t.amountIn : position;
      const soldCost = position === 0n ? 0n : (cost * sold) / position;
      realized += t.amountOut - soldCost;
      cost -= soldCost;
      position -= sold;
      sells++;
      if (t.amountOut > soldCost) wins++;
    } else {
      continue; // not a trade against the base token
    }
    sample(t);
  }
  for (; nextSample < b1; nextSample += SAMPLE_BLOCKS) sample({ block: nextSample, logIndex: END_OF_BLOCK });
  const pnl = sample({ block: b1, logIndex: END_OF_BLOCK });

  const drawdownBps = maxDeployed === 0n ? 0 : Number((drawdown * 10_000n) / maxDeployed > 10_000n ? 10_000n : (drawdown * 10_000n) / maxDeployed);
  const actions = trades.length + inputs.rejections;
  const rejectionBps = actions === 0 ? 0 : Math.floor((inputs.rejections * 10_000) / actions);

  let tier = 0;
  if (trades.length > 0) {
    const lossWithinTenPercent = pnl * 10_000n >= -1_000n * maxDeployed;
    if (pnl >= 0n && drawdownBps <= 1_000 && rejectionBps <= 2_000) tier = 2;
    else if (lossWithinTenPercent && drawdownBps <= 2_500 && rejectionBps <= 5_000) tier = 1;
  }

  const account = getAddress(inputs.account);
  const payload =
    `{"v":${SCORE_VERSION},"agent":"${inputs.agent.toLowerCase()}","account":"${account.toLowerCase()}"` +
    `,"b0":${b0},"b1":${b1},"tier":${tier},"trades":${trades.length},"sells":${sells},"wins":${wins}` +
    `,"pnl":"${formatUnitsExact(pnl, inputs.baseDecimals)}","realized":"${formatUnitsExact(realized, inputs.baseDecimals)}"` +
    `,"drawdownBps":${drawdownBps},"rejections":${inputs.rejections},"gas":"${inputs.gasUsed}"}`;

  return {
    version: SCORE_VERSION,
    agent: inputs.agent,
    account,
    b0,
    b1,
    tier,
    trades: trades.length,
    sells,
    wins,
    pnl,
    realized,
    drawdownBps,
    rejections: inputs.rejections,
    gasUsed: inputs.gasUsed,
    payload,
    scoreHash: keccak256(stringToBytes(payload)),
  };
}

/** What a payload says, for display. Returns undefined when it is not a v1 payload. */
export type ScorePayload = {
  v: number;
  agent: Hex;
  account: Address;
  b0: number;
  b1: number;
  tier: number;
  trades: number;
  sells: number;
  wins: number;
  pnl: string;
  realized: string;
  drawdownBps: number;
  rejections: number;
  gas: string;
};

export function parseScorePayload(text: string | null | undefined): ScorePayload | undefined {
  if (!text) return undefined;
  try {
    const j = JSON.parse(text) as ScorePayload;
    return typeof j === "object" && j !== null && j.v === SCORE_VERSION && typeof j.tier === "number" ? j : undefined;
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ reading the chain

const NEW_OWNER = parseAbiItem("event NewOwner(bytes32 indexed node, bytes32 indexed label, address owner)");
const EXECUTED = parseAbiItem(
  "event Executed(bytes32 indexed agentNode, uint64 indexed nonce, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut, bytes32 rationaleHash)",
);
const REJECTED = parseAbiItem("event Rejected(bytes32 indexed agentNode, uint64 indexed nonce, uint8 code, bytes32 rationaleHash)");
const REPORTED = parseAbiItem("event AgentReported(bytes32 indexed agentNode, uint64 indexed nonce, string lastAction, bool paused)");
const PRICE_SET = parseAbiItem("event PriceSet(address indexed token, uint256 usdPrice)");

/** A read-only client for the scorer, on any RPC that serves eth_getLogs over wide ranges. */
export function scoreClient(rpcUrl: string): PublicClient {
  return createPublicClient({ transport: http(rpcUrl) });
}

export type ScoreSource = {
  /** A client on an RPC that serves eth_getLogs over wide ranges. */
  client: PublicClient;
  /** The Axion name registry, the oracle, and the block the deployment started at. */
  ens: Address;
  oracle: Address;
  startBlock: bigint;
  baseToken: Address;
  token: Address;
  baseDecimals?: number;
  tokenDecimals?: number;
  /** Largest block range per eth_getLogs call. */
  maxRange?: bigint;
};

async function logsIn<T>(from: bigint, to: bigint, maxRange: bigint, get: (from: bigint, to: bigint) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let start = from; start <= to; start += maxRange) {
    const end = start + maxRange - 1n < to ? start + maxRange - 1n : to;
    out.push(...(await get(start, end)));
  }
  return out;
}

/** Where and when an agent's name was created: the start of its scored history. */
export async function agentRegistration(
  s: ScoreSource,
  name: string,
  upTo: bigint,
): Promise<{ agent: Hex; account: Address; b0: bigint }> {
  const labels = name.split(".");
  if (labels.length < 3) throw new Error("Not an agent name");
  const agent = nodeOf(name);
  const parent = nodeOf(labels.slice(1).join("."));
  const label = keccak256(stringToBytes(labels[0]!));
  const logs = await logsIn(s.startBlock, upTo, s.maxRange ?? 40_000n, (fromBlock, toBlock) =>
    s.client.getLogs({ address: s.ens, event: NEW_OWNER, args: { node: parent, label }, fromBlock, toBlock }),
  );
  const first = logs[0];
  if (!first || first.blockNumber === null) throw new Error(`${name} was never registered`);
  return { agent, account: getAddress(first.args.owner!), b0: first.blockNumber };
}

/** Reads everything `computeScore` needs for `name` up to block `b1`. */
export async function collectScoreInputs(s: ScoreSource, name: string, b1: bigint): Promise<ScoreInputs> {
  const maxRange = s.maxRange ?? 40_000n;
  const { agent, account, b0 } = await agentRegistration(s, name, b1);
  if (b1 <= b0) throw new Error("b1 must be after the block the agent was registered in");
  const range = <T>(get: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>) => logsIn(b0, b1, maxRange, get);

  const [executed, rejected, reported, priceLogs] = await Promise.all([
    range((fromBlock, toBlock) => s.client.getLogs({ address: account, event: EXECUTED, args: { agentNode: agent }, fromBlock, toBlock })),
    range((fromBlock, toBlock) => s.client.getLogs({ address: account, event: REJECTED, args: { agentNode: agent }, fromBlock, toBlock })),
    range((fromBlock, toBlock) => s.client.getLogs({ address: account, event: REPORTED, args: { agentNode: agent }, fromBlock, toBlock })),
    logsIn(s.startBlock, b1, maxRange, (fromBlock, toBlock) =>
      s.client.getLogs({ address: s.oracle, event: PRICE_SET, args: { token: s.token }, fromBlock, toBlock }),
    ),
  ]);

  const hashes = [...new Set([...executed, ...rejected, ...reported].map((l) => l.transactionHash!))].sort();
  let gasUsed = 0n;
  let feesWei = 0n;
  for (const hash of hashes) {
    const receipt = await s.client.getTransactionReceipt({ hash });
    gasUsed += receipt.gasUsed;
    feesWei += receipt.gasUsed * receipt.effectiveGasPrice;
  }
  const rejectionsByCode: Record<string, number> = {};
  for (const rejection of rejected) {
    const code = Number(rejection.args.code);
    const label = rejectCodeFromId(code) ?? `CODE_${code}`;
    rejectionsByCode[label] = (rejectionsByCode[label] ?? 0) + 1;
  }

  return {
    agent,
    account,
    b0,
    b1,
    baseToken: s.baseToken,
    baseDecimals: s.baseDecimals ?? 6,
    tokenDecimals: s.tokenDecimals ?? 18,
    trades: executed.map((l) => ({
      block: l.blockNumber!,
      logIndex: l.logIndex!,
      tx: l.transactionHash!,
      tokenIn: l.args.tokenIn!,
      tokenOut: l.args.tokenOut!,
      amountIn: l.args.amountIn!,
      amountOut: l.args.amountOut!,
    })),
    rejections: rejected.length,
    gasUsed,
    evidence: { rejectionsByCode, feesWei, transactionHashes: hashes },
    prices: priceLogs.map((l) => ({ block: l.blockNumber!, logIndex: l.logIndex!, usdPrice: l.args.usdPrice! })),
  };
}

/** Collects the inputs and computes the score in one step. */
export async function scoreAgent(s: ScoreSource, name: string, b1: bigint): Promise<Score> {
  return computeScore(await collectScoreInputs(s, name, b1));
}

// ------------------------------------------------------------------ ScoreBond calls

/** Owner calls for an Auditor account: approve the bond, then post the score. */
export function postScoreCalls(p: { scoreBond: Address; bondToken: Address; bond: bigint; score: Pick<Score, "agent" | "b0" | "b1" | "tier" | "payload"> }): Call[] {
  return [
    { target: p.bondToken, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [p.scoreBond, p.bond] }) },
    {
      target: p.scoreBond,
      value: 0n,
      data: encodeFunctionData({
        abi: scoreBondAbi,
        functionName: "postScore",
        args: [p.score.agent, p.score.b0, p.score.b1, p.score.tier, p.score.payload],
      }),
    },
  ];
}

/** Owner calls for a challenger account: approve the bond, then challenge. */
export function challengeCalls(p: { scoreBond: Address; bondToken: Address; bond: bigint; scoreId: bigint }): Call[] {
  return [
    { target: p.bondToken, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [p.scoreBond, p.bond] }) },
    { target: p.scoreBond, value: 0n, data: encodeFunctionData({ abi: scoreBondAbi, functionName: "challenge", args: [p.scoreId] }) },
  ];
}

/** Owner call for a committee account: its verdict on a challenged score. */
export function voteCall(scoreBond: Address, scoreId: bigint, wrong: boolean): Call {
  return { target: scoreBond, value: 0n, data: encodeFunctionData({ abi: scoreBondAbi, functionName: "vote", args: [scoreId, wrong] }) };
}

const SCORE_POSTED = parseAbiItem(
  "event ScorePosted(uint256 indexed scoreId, bytes32 indexed agent, address indexed poster, uint64 b0, uint64 b1, uint8 tier, string payload)",
);

/** The payload a score was posted with. ScoreBond stores only its hash; the text is in the event. */
export async function postedPayload(
  client: PublicClient,
  scoreBond: Address,
  scoreId: bigint,
  fromBlock: bigint,
  maxRange = 40_000n,
): Promise<string | undefined> {
  const head = await client.getBlockNumber();
  const logs = await logsIn(fromBlock, head, maxRange, (from, to) =>
    client.getLogs({ address: scoreBond, event: SCORE_POSTED, args: { scoreId }, fromBlock: from, toBlock: to }),
  );
  return logs[0]?.args.payload;
}
