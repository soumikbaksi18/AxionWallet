import { bytesToHex, hexToBytes, stringToBytes } from "viem";
import { describe, expect, it } from "vitest";
import {
  isValidMnemonic,
  KDF,
  keypairFromSeed,
  newMnemonic,
  pqSign,
  pqVerify,
  publicKeyOf,
  seedFromMnemonic,
  SLH_DSA,
  splitPublicKey,
} from "../src/index.js";
import { TEST_MNEMONIC, testKeypair } from "./fixtures.js";

/** The browser path: WebCrypto PBKDF2 (BIP-39) then WebCrypto HKDF, as the wallet UI does it. */
async function webCryptoSeed(phrase: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const pw = await crypto.subtle.importKey("raw", enc.encode(phrase.normalize("NFKD")), "PBKDF2", false, ["deriveBits"]);
  const bip39 = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-512", salt: enc.encode("mnemonic"), iterations: 2048 },
    pw,
    512,
  );
  const ikm = await crypto.subtle.importKey("raw", bip39, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(KDF.salt), info: enc.encode(KDF.ownerInfo) },
    ikm,
    48 * 8,
  );
  return new Uint8Array(bits);
}

describe("mnemonic → seed", () => {
  it("generates valid 24-word phrases", () => {
    const phrase = newMnemonic();
    expect(phrase.split(" ")).toHaveLength(24);
    expect(isValidMnemonic(phrase)).toBe(true);
  });

  it("matches the browser's WebCrypto derivation byte for byte", async () => {
    const seed = await seedFromMnemonic(TEST_MNEMONIC);
    expect(seed).toHaveLength(SLH_DSA.seedBytes);
    expect(bytesToHex(seed)).toBe(bytesToHex(await webCryptoSeed(TEST_MNEMONIC)));
  });

  it("ignores case and spacing, and rejects bad phrases", async () => {
    const messy = `  ${TEST_MNEMONIC.toUpperCase().replaceAll(" ", "   ")} `;
    expect(bytesToHex(await seedFromMnemonic(messy))).toBe(bytesToHex(await seedFromMnemonic(TEST_MNEMONIC)));
    await expect(seedFromMnemonic(TEST_MNEMONIC.replace(/art$/, "abandon"))).rejects.toThrow("Invalid recovery phrase");
  });

  it("separates owner keys from other roles", async () => {
    const owner = await seedFromMnemonic(TEST_MNEMONIC);
    const other = await seedFromMnemonic(TEST_MNEMONIC, "axion/slh-dsa-sha2-128s/other/v1");
    expect(bytesToHex(owner)).not.toBe(bytesToHex(other));
  });
});

describe("SLH-DSA-SHA2-128s keys", () => {
  it("derives the same keypair from the same seed, with PK.seed taken from the seed", () => {
    const seed = Uint8Array.from({ length: 48 }, (_, i) => i);
    const a = keypairFromSeed(seed);
    expect(a.publicKey).toBe(testKeypair().publicKey);
    expect(a.secretKey).toHaveLength(SLH_DSA.secretKeyBytes);
    expect(publicKeyOf(a.secretKey)).toBe(a.publicKey);
    const { pkSeed, pkRoot } = splitPublicKey(a.publicKey);
    expect(pkSeed).toBe(bytesToHex(seed.slice(32, 48)));
    expect(hexToBytes(pkRoot)).toHaveLength(16);
  });

  it("refuses seeds of the wrong length", () => {
    expect(() => keypairFromSeed(new Uint8Array(32))).toThrow();
  });
});

describe("signing", () => {
  const { publicKey, secretKey } = testKeypair();
  const msg = stringToBytes("swap 25 USDC for WETH");

  it("signs and verifies; deterministic mode is reproducible", () => {
    const a = pqSign(msg, secretKey, "intent", { randomized: false });
    const b = pqSign(msg, secretKey, "intent", { randomized: false });
    expect(a).toBe(b);
    expect(hexToBytes(a)).toHaveLength(SLH_DSA.signatureBytes);
    expect(pqVerify(a, msg, publicKey, "intent")).toBe(true);
  });

  it("binds the signature to its context, message and key", () => {
    const sig = pqSign(msg, secretKey, "intent", { randomized: false });
    expect(pqVerify(sig, msg, publicKey, "auth")).toBe(false);
    expect(pqVerify(sig, stringToBytes("swap 26 USDC for WETH"), publicKey, "intent")).toBe(false);
    const otherKey = keypairFromSeed(new Uint8Array(48).fill(7)).publicKey;
    expect(pqVerify(sig, msg, otherKey, "intent")).toBe(false);
    const flipped = hexToBytes(sig);
    flipped[100]! ^= 1;
    expect(pqVerify(bytesToHex(flipped), msg, publicKey, "intent")).toBe(false);
  });

  it("returns false on malformed input instead of throwing", () => {
    expect(pqVerify("0x1234", msg, publicKey, "intent")).toBe(false);
    expect(pqVerify(`0x${"00".repeat(SLH_DSA.signatureBytes)}`, msg, "0x00", "intent")).toBe(false);
  });

  it("hedged signatures differ but both verify", () => {
    const a = pqSign(msg, secretKey, "auth");
    const b = pqSign(msg, secretKey, "auth");
    expect(a).not.toBe(b);
    expect(pqVerify(a, msg, publicKey, "auth") && pqVerify(b, msg, publicKey, "auth")).toBe(true);
  });
});
