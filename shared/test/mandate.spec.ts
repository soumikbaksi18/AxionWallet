import { parseUnits, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { decodeMandate, defaultMandate, encodeMandate, validateMandate } from "../src/index.js";
import { PEPE, USDC, WETH } from "./fixtures.js";

const NOW = 1_800_000_000n;
const POOL: Hex = `0x${"ab".repeat(32)}`;
const m = defaultMandate({ baseToken: USDC, tokens: [WETH], poolId: POOL, now: NOW });

describe("mandate", () => {
  it("defaults to $50/day, $250 allocation, 1%, 7 days, 6 per hour", () => {
    expect(m.dailyCap).toBe(parseUnits("50", 6));
    expect(m.allocationCap).toBe(parseUnits("250", 6));
    expect(m.maxSlippageBps).toBe(100);
    expect(m.expiresAt - NOW).toBe(7n * 86_400n);
    expect(m.maxActionsPerHour).toBe(6);
    expect(validateMandate(m, NOW)).toEqual([]);
  });

  it("round-trips through the ABI encoding stored in axion.policy", () => {
    const multi = { ...m, tokens: [WETH, PEPE] };
    expect(decodeMandate(encodeMandate(multi))).toEqual(multi);
  });

  it("catches unsafe settings", () => {
    const problems = (over: Partial<typeof m>) => validateMandate({ ...m, ...over }, NOW);
    expect(problems({ tokens: [] })).toHaveLength(1);
    expect(problems({ tokens: [USDC] })[0]).toMatch(/base token/);
    expect(problems({ tokens: [WETH, WETH] })[0]).toMatch(/repeat/);
    expect(problems({ dailyCap: 0n })[0]).toMatch(/Daily cap/);
    expect(problems({ dailyCap: parseUnits("300", 6) })[0]).toMatch(/exceed/);
    expect(problems({ maxSlippageBps: 501 })[0]).toMatch(/slippage/);
    expect(problems({ expiresAt: NOW })[0]).toMatch(/future/);
    expect(problems({ expiresAt: NOW + 91n * 86_400n })[0]).toMatch(/90 days/);
    expect(problems({ maxActionsPerHour: 61 })[0]).toMatch(/per hour/);
  });
});
