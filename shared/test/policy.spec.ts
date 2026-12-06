import { parseUnits, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import {
  applyExecution,
  ATLAS,
  defaultMandate,
  EMPTY_LEDGER,
  evaluate,
  makeIntent,
  REASON,
  REJECT_CODES,
  rejectCodeFromId,
  rejectCodeId,
  rollLedger,
  type Intent,
  type Ledger,
  type PolicyInput,
  type RejectCode,
} from "../src/index.js";
import { ACCOUNT, ATTACKER, PEPE, USDC, WETH } from "./fixtures.js";

const NOW = 1_800_000_000n;
const POOL: Hex = `0x${"ab".repeat(32)}`;
const usd = (n: string) => parseUnits(n, 6);
const mandate = defaultMandate({ baseToken: USDC, tokens: [WETH], poolId: POOL, now: NOW - 100n });

const buy = (amount: string, extra: Partial<Intent> = {}): Intent => ({
  ...makeIntent({
    agentNode: `0x${"11".repeat(32)}`,
    tokenIn: USDC,
    tokenOut: WETH,
    amountIn: usd(amount),
    minAmountOut: 990n,
    poolId: POOL,
    recipient: ACCOUNT,
    deadline: NOW + 300n,
    nonce: 0n,
    rationale: "test",
  }),
  ...extra,
});

const input = (intent: Intent, over: Partial<PolicyInput> = {}): PolicyInput => ({
  intent,
  mandate,
  status: "active",
  account: ACCOUNT,
  now: NOW,
  ledger: rollLedger(EMPTY_LEDGER, NOW),
  oracleAmountOut: 1000n,
  ...over,
});

const codeOf = (i: PolicyInput) => {
  const v = evaluate(i);
  return v.ok ? undefined : v.code;
};

describe("reject codes", () => {
  it("number from 1 in a fixed order and round-trip", () => {
    REJECT_CODES.forEach((c, i) => {
      expect(rejectCodeId(c)).toBe(i + 1);
      expect(rejectCodeFromId(i + 1)).toBe(c);
    });
    expect(rejectCodeFromId(0)).toBeUndefined();
  });

  it("each has a reason; ATLAS ids are well-formed", () => {
    for (const c of REJECT_CODES) expect(REASON[c]).toBeTruthy();
    for (const a of Object.values(ATLAS)) expect(a!.id).toMatch(/^AML\.T\d{4}(\.\d{3})?$/);
  });
});

describe("evaluate", () => {
  it("passes a clean buy and reports every check", () => {
    const v = evaluate(input(buy("25")));
    expect(v.ok).toBe(true);
    expect(v.direction).toBe("buy");
    expect(v.checks.map((c) => c.code)).toEqual([
      "STATUS_PAUSED",
      "MANDATE_EXPIRED",
      "DEADLINE",
      "TOKEN_NOT_ALLOWED",
      "POOL_NOT_ALLOWED",
      "RECIPIENT_NOT_ACCOUNT",
      "RATE_LIMIT",
      "DAILY_CAP",
      "ALLOCATION_CAP",
      "SLIPPAGE",
    ]);
  });

  const cases: [RejectCode, PolicyInput][] = [
    ["STATUS_PAUSED", input(buy("1"), { status: "paused" })],
    ["STATUS_REVOKED", input(buy("1"), { status: "revoked" })],
    ["MANDATE_EXPIRED", input(buy("1"), { now: mandate.expiresAt })],
    ["DEADLINE", input(buy("1", { deadline: NOW - 1n }))],
    ["TOKEN_NOT_ALLOWED", input(buy("1", { tokenOut: PEPE }))],
    ["POOL_NOT_ALLOWED", input(buy("1", { poolId: `0x${"cd".repeat(32)}` }))],
    ["RECIPIENT_NOT_ACCOUNT", input(buy("1", { recipient: ATTACKER }))],
    ["RATE_LIMIT", input(buy("1"), { ledger: { ...rollLedger(EMPTY_LEDGER, NOW), actionsThisHour: 6 } })],
    ["DAILY_CAP", input(buy("50.01"))],
    ["ALLOCATION_CAP", input(buy("10"), { ledger: { ...rollLedger(EMPTY_LEDGER, NOW), deployed: usd("245") } })],
    ["SLIPPAGE", input(buy("1", { minAmountOut: 989n }))],
  ];
  it.each(cases)("rejects with %s", (code, i) => {
    expect(codeOf(i)).toBe(code);
  });

  it("reports the first failure in contract order", () => {
    expect(codeOf(input(buy("500", { recipient: ATTACKER, tokenOut: PEPE }), { status: "paused" }))).toBe("STATUS_PAUSED");
    expect(codeOf(input(buy("500", { recipient: ATTACKER, tokenOut: PEPE })))).toBe("TOKEN_NOT_ALLOWED");
  });

  it("refuses swaps between two non-base tokens", () => {
    const m = { ...mandate, tokens: [WETH, PEPE] };
    expect(codeOf(input(buy("1", { tokenIn: WETH, tokenOut: PEPE }), { mandate: m }))).toBe("TOKEN_NOT_ALLOWED");
  });

  it("lets sells back to base through even when both caps are used up", () => {
    const ledger: Ledger = { ...rollLedger(EMPTY_LEDGER, NOW), spentToday: usd("50"), deployed: usd("250") };
    const sell = buy("0", { tokenIn: WETH, tokenOut: USDC, amountIn: 10n ** 16n });
    const v = evaluate(input(sell, { ledger }));
    expect(v.ok).toBe(true);
    expect(v.direction).toBe("sell");
  });

  it("resets the daily cap at UTC midnight and the rate limit each hour", () => {
    const yesterday: Ledger = { ...rollLedger(EMPTY_LEDGER, NOW - 86_400n), spentToday: usd("50"), actionsThisHour: 6 };
    expect(evaluate(input(buy("25"), { ledger: yesterday })).ok).toBe(true);
  });

  it("accepts minAmountOut exactly at the oracle floor", () => {
    expect(evaluate(input(buy("1", { minAmountOut: 990n }))).ok).toBe(true);
  });
});

describe("applyExecution", () => {
  it("tracks spend and exposure on buys and frees exposure on sells", () => {
    let l = rollLedger(EMPTY_LEDGER, NOW);
    l = applyExecution(l, { direction: "buy", amountIn: usd("30"), amountOut: 1n, now: NOW });
    expect([l.spentToday, l.deployed, l.actionsThisHour]).toEqual([usd("30"), usd("30"), 1]);
    l = applyExecution(l, { direction: "sell", amountIn: 1n, amountOut: usd("12"), now: NOW });
    expect([l.spentToday, l.deployed, l.actionsThisHour]).toEqual([usd("30"), usd("18"), 2]);
    l = applyExecution(l, { direction: "sell", amountIn: 1n, amountOut: usd("40"), now: NOW });
    expect(l.deployed).toBe(0n);
  });
});
