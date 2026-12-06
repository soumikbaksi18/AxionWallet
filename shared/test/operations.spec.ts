import { encodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import {
  agentReportDigest,
  ownerCallsDigest,
  signAgentReport,
  signOwnerCalls,
  verifyAgentReport,
  verifyOwnerCalls,
  type OwnerCalls,
} from "../src/index.js";
import { ACCOUNT, testKeypair, USDC } from "./fixtures.js";

const domain = { chainId: 11155111, account: ACCOUNT };
const op: OwnerCalls = {
  calls: [
    {
      target: USDC,
      value: 0n,
      data: encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), args: [ACCOUNT, 1n] }),
    },
  ],
  nonce: 0n,
  deadline: 1_800_000_000n,
};
const report = { agentNode: `0x${"11".repeat(32)}` as const, lastAction: "self-paused: drawdown breaker", pause: true, nonce: 4n };

describe("owner calls and agent reports", () => {
  it("bind to chain, account and contents", () => {
    const d = ownerCallsDigest(op, domain);
    expect(ownerCallsDigest(op, { ...domain, chainId: 1 })).not.toBe(d);
    expect(ownerCallsDigest({ ...op, calls: [{ ...op.calls[0]!, value: 1n }] }, domain)).not.toBe(d);
    expect(ownerCallsDigest({ ...op, calls: [] }, domain)).not.toBe(d);
    expect(agentReportDigest({ ...report, pause: false }, domain)).not.toBe(agentReportDigest(report, domain));
  });

  it("sign and verify", () => {
    const { publicKey, secretKey } = testKeypair();
    const s1 = signOwnerCalls(op, domain, secretKey, { randomized: false });
    expect(verifyOwnerCalls(op, domain, s1, publicKey)).toBe(true);
    expect(verifyOwnerCalls({ ...op, nonce: 1n }, domain, s1, publicKey)).toBe(false);
    const s2 = signAgentReport(report, domain, secretKey, { randomized: false });
    expect(verifyAgentReport(report, domain, s2, publicKey)).toBe(true);
    expect(verifyAgentReport({ ...report, lastAction: "all good" }, domain, s2, publicKey)).toBe(false);
  });
});
