import { concat, encodeAbiParameters, keccak256, parseUnits, stringToBytes, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import {
  decodeIntent,
  encodeIntent,
  INTENT_TYPE,
  INTENT_TYPEHASH,
  intentDigest,
  intentFromJson,
  intentToJson,
  makeIntent,
  OWNER_NODE,
  rationaleHash,
  signIntent,
  verifyIntent,
  type Intent,
} from "../src/index.js";
import { ACCOUNT, testKeypair, USDC, WETH } from "./fixtures.js";

const POOL: Hex = `0x${"ab".repeat(32)}`;
const domain = { chainId: 11155111, account: ACCOUNT };

const intent: Intent = makeIntent({
  agentNode: `0x${"11".repeat(32)}`,
  tokenIn: USDC,
  tokenOut: WETH,
  amountIn: parseUnits("25", 6),
  minAmountOut: 7_250_000_000_000_000n,
  poolId: POOL,
  recipient: ACCOUNT,
  deadline: 1_800_000_000n,
  nonce: 3n,
  rationale: "EMA(9) crossed above EMA(21) with ADX 27; buying 25 USDC of WETH.",
});

/** Exactly what the Solidity side computes: abi.encode + keccak, EIP-712 by hand. */
function solidityDigest(i: Intent, chainId: number, account: Hex): Hex {
  const domainTypehash = keccak256(stringToBytes("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"));
  const separator = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [domainTypehash, keccak256(stringToBytes("Axion")), keccak256(stringToBytes("1")), BigInt(chainId), account],
    ),
  );
  const structHash = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" }, { type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "uint256" },
        { type: "uint256" }, { type: "bytes32" }, { type: "address" }, { type: "uint64" }, { type: "uint64" }, { type: "bytes32" },
      ],
      [INTENT_TYPEHASH, i.agentNode, i.tokenIn, i.tokenOut, i.amountIn, i.minAmountOut, i.poolId, i.recipient, i.deadline, i.nonce, i.rationaleHash],
    ),
  );
  return keccak256(concat(["0x1901", separator, structHash]));
}

describe("intent digest", () => {
  it("has the typehash string the contract hard-codes", () => {
    expect(INTENT_TYPE).toBe(
      "Intent(bytes32 agentNode,address tokenIn,address tokenOut,uint256 amountIn,uint256 minAmountOut,bytes32 poolId,address recipient,uint64 deadline,uint64 nonce,bytes32 rationaleHash)",
    );
  });

  it("matches a hand-built EIP-712 digest", () => {
    expect(intentDigest(intent, domain)).toBe(solidityDigest(intent, domain.chainId, domain.account));
  });

  it("changes with chain, account and every field (no cross-chain or cross-account replay)", () => {
    const base = intentDigest(intent, domain);
    expect(intentDigest(intent, { ...domain, chainId: 1 })).not.toBe(base);
    expect(intentDigest(intent, { ...domain, account: USDC })).not.toBe(base);
    expect(intentDigest({ ...intent, nonce: 4n }, domain)).not.toBe(base);
    expect(intentDigest({ ...intent, agentNode: OWNER_NODE }, domain)).not.toBe(base);
    expect(intentDigest({ ...intent, rationaleHash: rationaleHash("something else") }, domain)).not.toBe(base);
  });

  it("hashes rationale in NFC so the same text gives the same hash", () => {
    expect(rationaleHash("café")).toBe(rationaleHash("café"));
  });
});

describe("intent signing", () => {
  it("verifies only for the same intent, domain and key", () => {
    const { publicKey, secretKey } = testKeypair();
    const signed = signIntent(intent, domain, secretKey, { randomized: false });
    expect(verifyIntent(intent, domain, signed.signature, publicKey)).toBe(true);
    expect(verifyIntent({ ...intent, amountIn: intent.amountIn + 1n }, domain, signed.signature, publicKey)).toBe(false);
    expect(verifyIntent(intent, { ...domain, chainId: 1 }, signed.signature, publicKey)).toBe(false);
  });
});

describe("intent encoding", () => {
  it("round-trips through ABI and JSON", () => {
    expect(decodeIntent(encodeIntent(intent))).toEqual(intent);
    expect(intentFromJson(JSON.parse(JSON.stringify(intentToJson(intent))))).toEqual(intent);
  });

  it("rejects malformed JSON from untrusted sources", () => {
    const json = intentToJson(intent);
    expect(() => intentFromJson({ ...json, amountIn: "-1" })).toThrow("amountIn");
    expect(() => intentFromJson({ ...json, amountIn: 25 })).toThrow("amountIn");
    expect(() => intentFromJson({ ...json, nonce: (2n ** 64n).toString() })).toThrow("nonce");
    expect(() => intentFromJson({ ...json, recipient: "0xnope" })).toThrow("recipient");
    expect(() => intentFromJson({ ...json, poolId: "0x1234" })).toThrow("poolId");
    expect(() => intentFromJson(null)).toThrow();
  });
});
