import { getAddress, keccak256, toHex, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import {
  consentDigest,
  ensServiceOf,
  erc7930,
  keypairFromSeed,
  nodeOf,
  parseRegistrationUri,
  registrationFile,
  registrationUri,
  signConsent,
  verifyConsent,
  type Consent,
} from "../src/index.js";

describe("ERC-7930 addresses", () => {
  // The worked examples of ENSIP-25 and ENSIP-31.
  it("encodes the ERC-8004 registry on mainnet as ENSIP-25 does", () => {
    expect(erc7930(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432")).toBe("0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432");
  });
  it("encodes USDC on Base and native ETH as ENSIP-31 does", () => {
    expect(erc7930(8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")).toBe("0x0001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(erc7930(1)).toBe("0x00010000010100");
  });
});

describe("ENSIP-28 consent", () => {
  const consent: Consent = {
    node: nodeOf("trader.alice.axion.eth"),
    accountChainId: 11155111,
    account: getAddress("0x00000000000000000000000000000000000000aa"),
    expiresAt: 1_900_000_000n,
  };

  it("hashes with the ENSIP's domain separator and type hash", () => {
    const structHash = keccak256(
      `0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d${consent.node.slice(2)}${toHex(11155111, { size: 32 }).slice(2)}${consent.account.slice(2).toLowerCase().padStart(64, "0")}${toHex(consent.expiresAt, { size: 32 }).slice(2)}` as Hex,
    );
    const digest = keccak256(`0x19010e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6${structHash.slice(2)}` as Hex);
    expect(consentDigest(consent, 11155111)).toBe(digest);
  });

  it("is signed by the owner's key and by no other, for this name only", () => {
    const owner = keypairFromSeed(new Uint8Array(48).fill(7));
    const other = keypairFromSeed(new Uint8Array(48).fill(8));
    const signature = signConsent(consent, 11155111, owner.secretKey, { randomized: false });
    expect(verifyConsent(consent, 11155111, signature, owner.publicKey)).toBe(true);
    expect(verifyConsent(consent, 11155111, signature, other.publicKey)).toBe(false);
    expect(verifyConsent({ ...consent, node: nodeOf("trader.bob.axion.eth") }, 11155111, signature, owner.publicKey)).toBe(false);
  }, 60_000);
});

describe("ERC-8004 registration file", () => {
  it("round-trips through its data URI and names the ENS name it claims", () => {
    const file = registrationFile({ ensName: "trader.alice.axion.eth", description: "Trades USDC/WETH — within limits", web: "https://example.org" });
    const back = parseRegistrationUri(registrationUri(file));
    expect(back).toEqual(file);
    expect(ensServiceOf(back)).toBe("trader.alice.axion.eth");
    expect(parseRegistrationUri("https://example.org/agent.json")).toBeNull();
  });
});
