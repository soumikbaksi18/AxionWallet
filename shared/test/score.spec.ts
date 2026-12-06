import { describe, expect, it } from "vitest";
import { keccak256, stringToBytes } from "viem";
import { computeScore, formatUnitsExact, parseScorePayload, SAMPLE_BLOCKS, type ScoreInputs } from "../src/score.js";

const USDC = "0x3926A1DC788fd15550C642877f71Aab100D57030";
const WETH = "0xd83Ec3a735554DF5Be2e844875B9b0F4E9F1E3BE";
const TX = `0x${"11".repeat(32)}` as const;
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const eth = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
const price = (block: bigint, p: number) => ({ block, logIndex: 0, usdPrice: BigInt(p) * 10n ** 18n });

const base = (over: Partial<ScoreInputs> = {}): ScoreInputs => ({
  agent: `0x${"ab".repeat(32)}`,
  account: "0xc169635817b23C031c50F8DcdABa29Af3179F0bE",
  b0: 1000n,
  b1: 3000n,
  baseToken: USDC,
  baseDecimals: 6,
  tokenDecimals: 18,
  trades: [],
  rejections: 0,
  gasUsed: 0n,
  prices: [price(900n, 3000)],
  ...over,
});
const buy = (block: bigint, usdIn: number, ethOut: number) => ({ block, logIndex: 5, tx: TX, tokenIn: USDC, tokenOut: WETH, amountIn: usd(usdIn), amountOut: eth(ethOut) }) as const;
const sell = (block: bigint, ethIn: number, usdOut: number) => ({ block, logIndex: 5, tx: TX, tokenIn: WETH, tokenOut: USDC, amountIn: eth(ethIn), amountOut: usd(usdOut) }) as const;

describe("scorer v1", () => {
  it("formats signed fixed-point exactly", () => {
    expect(formatUnitsExact(-12345n, 6)).toBe("-0.012345");
    expect(formatUnitsExact(1_250_000n, 6)).toBe("1.250000");
    expect(formatUnitsExact(0n, 6)).toBe("0.000000");
  });

  it("gives an agent that never traded the lowest tier", () => {
    const s = computeScore(base({ rejections: 3 }));
    expect(s.tier).toBe(0);
    expect(s.pnl).toBe(0n);
    expect(s.trades).toBe(0);
  });

  it("scores a winning round trip as high", () => {
    const s = computeScore(base({ trades: [buy(1100n, 30, 0.01), sell(1500n, 0.01, 33)], prices: [price(900n, 3000), price(1400n, 3300)] }));
    expect(s.realized).toBe(usd(3));
    expect(s.pnl).toBe(usd(3));
    expect(s.sells).toBe(1);
    expect(s.wins).toBe(1);
    expect(s.drawdownBps).toBe(0);
    expect(s.tier).toBe(2);
  });

  it("marks an open position to the oracle and counts the drawdown between trades", () => {
    // Buys 0.01 ETH for $30 at $3,000; the price falls to $2,400 at block 1200 and recovers.
    const s = computeScore(base({ trades: [buy(1100n, 30, 0.01)], prices: [price(900n, 3000), price(1200n, 2400), price(2000n, 3000)] }));
    expect(1100n + SAMPLE_BLOCKS).toBe(1400n); // the fall is seen by a block sample, not a trade
    expect(s.pnl).toBe(0n);
    expect(s.drawdownBps).toBe(2000); // $6 on $30 deployed
    expect(s.tier).toBe(1);
  });

  it("drops to low on a deep loss", () => {
    const s = computeScore(base({ trades: [buy(1100n, 30, 0.01), sell(1500n, 0.01, 20)] }));
    expect(s.realized).toBe(usd(-10));
    expect(s.wins).toBe(0);
    expect(s.tier).toBe(0);
  });

  it("uses average cost across buys", () => {
    const s = computeScore(base({ trades: [buy(1100n, 30, 0.01), buy(1200n, 20, 0.01), sell(1300n, 0.01, 28)] }));
    expect(s.realized).toBe(usd(3)); // cost of half the position is $25
  });

  it("lets many rejections cost a tier", () => {
    const trades = [buy(1100n, 30, 0.01), sell(1500n, 0.01, 33)];
    expect(computeScore(base({ trades, rejections: 1 })).tier).toBe(1); // 1 of 3 actions rejected
    expect(computeScore(base({ trades, rejections: 3 })).tier).toBe(0); // 3 of 5
  });

  it("ignores trades and prices outside the range, and is independent of input order", () => {
    const trades = [sell(1500n, 0.01, 33), buy(1100n, 30, 0.01), buy(5000n, 100, 0.03)];
    const prices = [price(4000n, 9000), price(1400n, 3300), price(900n, 3000)];
    const a = computeScore(base({ trades, prices }));
    const b = computeScore(base({ trades: [...trades].reverse(), prices: [...prices].reverse() }));
    expect(a.payload).toBe(b.payload);
    expect(a.trades).toBe(2);
  });

  it("produces a canonical payload whose hash is the score's identity", () => {
    const s = computeScore(base({ trades: [buy(1100n, 5, 0.0016)], rejections: 1, gasUsed: 1_857_118n, prices: [price(900n, 3000)] }));
    expect(s.payload).toBe(
      `{"v":1,"agent":"0x${"ab".repeat(32)}","account":"0xc169635817b23c031c50f8dcdaba29af3179f0be","b0":1000,"b1":3000,"tier":1,"trades":1,"sells":0,"wins":0,"pnl":"-0.200000","realized":"0.000000","drawdownBps":400,"rejections":1,"gas":"1857118"}`,
    );
    expect(s.scoreHash).toBe(keccak256(stringToBytes(s.payload)));
    expect(parseScorePayload(s.payload)).toMatchObject({ v: 1, tier: 1, pnl: "-0.200000", b1: 3000 });
    expect(parseScorePayload("not json")).toBeUndefined();
    expect(s.payload.length).toBeLessThan(512);
  });
});
