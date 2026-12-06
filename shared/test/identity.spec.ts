import { concat, getAddress, keccak256, size, slice, type Address } from "viem";
import { describe, expect, it } from "vitest";
import {
  accountSalt,
  agentName,
  authMessage,
  cloneInitCode,
  DYNAMIC_FEE_FLAG,
  encodeModelRecord,
  ENS_KEYS,
  ENS_WRITERS,
  nodeOf,
  parseModelRecord,
  parseStatus,
  poolIdOf,
  poolKey,
  predictAccountAddress,
  signAuth,
  userName,
  verifyAuth,
  type AuthChallenge,
} from "../src/index.js";
import { testKeypair, USDC, WETH } from "./fixtures.js";

const FACTORY: Address = getAddress("0x00000000000000000000000000000000000fac70");
const IMPL: Address = getAddress("0x0000000000000000000000000000000000001111");
const HOOK: Address = getAddress("0x0000000000000000000000000000000000000080");

describe("account address", () => {
  const { publicKey } = testKeypair();

  it("is the CREATE2 address of an ERC-1167 clone salted by the PQ key", () => {
    expect(size(cloneInitCode(IMPL))).toBe(55);
    const raw = keccak256(concat(["0xff", FACTORY, accountSalt(publicKey), keccak256(cloneInitCode(IMPL))]));
    expect(predictAccountAddress({ factory: FACTORY, implementation: IMPL, publicKey })).toBe(getAddress(slice(raw, 12)));
  });

  it("differs per key", () => {
    const other = `0x${"22".repeat(32)}` as const;
    expect(predictAccountAddress({ factory: FACTORY, implementation: IMPL, publicKey })).not.toBe(
      predictAccountAddress({ factory: FACTORY, implementation: IMPL, publicKey: other }),
    );
  });
});

describe("ENS", () => {
  it("builds user and agent names and their nodes", () => {
    expect(userName("alice")).toBe("alice.axion.eth");
    expect(agentName("alice")).toBe("trader.alice.axion.eth");
    expect(nodeOf("trader.alice.axion.eth")).toMatch(/^0x[0-9a-f]{64}$/);
    expect(() => userName("-bad")).toThrow();
    expect(() => userName("Alice!")).toThrow();
  });

  it("lets the agent write only its last action", () => {
    const agentKeys = Object.entries(ENS_WRITERS).filter(([, w]) => w === "agent").map(([k]) => k);
    expect(agentKeys).toEqual([ENS_KEYS.lastAction]);
    expect(ENS_WRITERS[ENS_KEYS.score]).toBe("scoreBond");
  });

  it("reads an unknown status as paused", () => {
    expect(parseStatus("active")).toBe("active");
    expect(parseStatus(" REVOKED ")).toBe("revoked");
    expect(parseStatus("")).toBe("paused");
    expect(parseStatus("actve")).toBe("paused");
    expect(parseStatus(undefined)).toBe("paused");
  });

  it("encodes the axion.model record", () => {
    const rec = { provider: "deepseek", model: "deepseek-chat" };
    expect(parseModelRecord(encodeModelRecord(rec))).toEqual(rec);
    expect(parseModelRecord("openai-compatible:org/model:v2")).toEqual({ provider: "openai-compatible", model: "org/model:v2" });
    expect(parseModelRecord("nocolon")).toBeUndefined();
  });
});

describe("Uniswap v4 pool id", () => {
  it("does not depend on token order, but does depend on fee and hook", () => {
    const a = poolKey({ tokenA: USDC, tokenB: WETH, fee: DYNAMIC_FEE_FLAG, tickSpacing: 60, hooks: HOOK });
    const b = poolKey({ tokenA: WETH, tokenB: USDC, fee: DYNAMIC_FEE_FLAG, tickSpacing: 60, hooks: HOOK });
    expect(a).toEqual(b);
    expect(BigInt(a.currency0) < BigInt(a.currency1)).toBe(true);
    expect(poolIdOf(a)).toBe(poolIdOf(b));
    expect(poolIdOf({ ...a, fee: 3000 })).not.toBe(poolIdOf(a));
    expect(() => poolKey({ tokenA: USDC, tokenB: USDC, fee: 3000, tickSpacing: 60, hooks: HOOK })).toThrow();
  });
});

describe("PQ sign-in", () => {
  const { publicKey, secretKey } = testKeypair();
  const accountFor = (pk: `0x${string}`) => predictAccountAddress({ factory: FACTORY, implementation: IMPL, publicKey: pk });
  const challenge: AuthChallenge = {
    domain: "axion.test",
    chainId: 11155111,
    account: accountFor(publicKey),
    publicKey,
    nonce: "n0nce1234567890abc",
    issuedAt: "2026-12-06T10:00:00.000Z",
    expiresAt: "2026-12-06T10:05:00.000Z",
  };
  const sig = signAuth(challenge, secretKey, { randomized: false });
  const opts = { domain: "axion.test", now: new Date("2026-12-06T10:01:00Z"), accountFor };

  it("puts the account and nonce in a readable message", () => {
    const msg = authMessage(challenge);
    expect(msg).toContain(challenge.account);
    expect(msg).toContain("Nonce: n0nce1234567890abc");
  });

  it("accepts a fresh, matching signature", () => {
    expect(verifyAuth(challenge, sig, opts)).toEqual({ ok: true });
  });

  it("rejects wrong domain, time, account, nonce format and signature", () => {
    expect(verifyAuth(challenge, sig, { ...opts, domain: "evil.test" })).toEqual({ ok: false, reason: "WRONG_DOMAIN" });
    expect(verifyAuth(challenge, sig, { ...opts, now: new Date("2026-12-06T10:05:00Z") })).toEqual({ ok: false, reason: "EXPIRED" });
    expect(verifyAuth(challenge, sig, { ...opts, now: new Date("2026-12-06T09:00:00Z") })).toEqual({ ok: false, reason: "NOT_YET_VALID" });
    expect(verifyAuth({ ...challenge, account: FACTORY }, sig, opts)).toEqual({ ok: false, reason: "WRONG_ACCOUNT" });
    expect(verifyAuth({ ...challenge, nonce: "short" }, sig, opts)).toEqual({ ok: false, reason: "BAD_FORMAT" });
    expect(verifyAuth({ ...challenge, expiresAt: "2026-12-06T11:00:00.000Z" }, sig, opts)).toEqual({ ok: false, reason: "BAD_FORMAT" });
    expect(verifyAuth({ ...challenge, chainId: 1 }, sig, opts)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
  });
});
