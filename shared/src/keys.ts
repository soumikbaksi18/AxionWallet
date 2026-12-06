import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { generateMnemonic, mnemonicToSeed, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { bytesToHex, hexToBytes, isHex, sliceHex, stringToBytes, type Hex } from "viem";
import { KDF, SIGNING_CONTEXT, SLH_DSA, type SigningContext } from "./constants.js";

export type PqKeypair = {
  /** PK.seed ‖ PK.root, 32 bytes. This is what goes on-chain and into `axion.pqkey`. */
  publicKey: Hex;
  /** SK.seed ‖ SK.prf ‖ PK.seed ‖ PK.root, 64 bytes. Never leaves the device or the key vault. */
  secretKey: Uint8Array;
};

export function normalizeMnemonic(phrase: string): string {
  return phrase.trim().toLowerCase().split(/\s+/).join(" ");
}

/** 24 words (256 bits of entropy). */
export function newMnemonic(): string {
  return generateMnemonic(wordlist, 256);
}

export function isValidMnemonic(phrase: string): boolean {
  return validateMnemonic(normalizeMnemonic(phrase), wordlist);
}

/**
 * BIP-39 seed → HKDF-SHA256 → 48 bytes of SLH-DSA seed material.
 * The same words always give the same key, and so the same account address.
 */
export async function seedFromMnemonic(phrase: string, info: string = KDF.ownerInfo): Promise<Uint8Array> {
  if (!isValidMnemonic(phrase)) throw new Error("Invalid recovery phrase");
  const ikm = await mnemonicToSeed(normalizeMnemonic(phrase));
  return hkdf(sha256, ikm, stringToBytes(KDF.salt), stringToBytes(info), SLH_DSA.seedBytes);
}

/** Fresh seed for a server-held agent key. */
export function randomSeed(): Uint8Array {
  return randomBytes(SLH_DSA.seedBytes);
}

export function keypairFromSeed(seed: Uint8Array): PqKeypair {
  if (seed.length !== SLH_DSA.seedBytes) throw new Error(`Seed must be ${SLH_DSA.seedBytes} bytes`);
  const { publicKey, secretKey } = slh_dsa_sha2_128s.keygen(seed);
  return { publicKey: bytesToHex(publicKey), secretKey };
}

export function publicKeyOf(secretKey: Uint8Array): Hex {
  return bytesToHex(slh_dsa_sha2_128s.getPublicKey(secretKey));
}

export function isPublicKey(value: unknown): value is Hex {
  return typeof value === "string" && isHex(value, { strict: true }) && value.length === 2 + SLH_DSA.publicKeyBytes * 2;
}

/** The two 16-byte halves the on-chain verifier needs. */
export function splitPublicKey(publicKey: Hex): { pkSeed: Hex; pkRoot: Hex } {
  if (!isPublicKey(publicKey)) throw new Error("Not an SLH-DSA-SHA2-128s public key");
  return { pkSeed: sliceHex(publicKey, 0, 16), pkRoot: sliceHex(publicKey, 16, 32) };
}

function asBytes(message: Uint8Array | Hex): Uint8Array {
  return typeof message === "string" ? hexToBytes(message) : message;
}

export type SignOptions = {
  /**
   * Hedged (randomized) signing is the default, as FIPS 205 recommends.
   * Set `false` for reproducible test vectors.
   */
  randomized?: boolean;
};

/** FIPS 205 pure-mode signature over `0x00 ‖ len(ctx) ‖ ctx ‖ message`. */
export function pqSign(message: Uint8Array | Hex, secretKey: Uint8Array, ctx: SigningContext, opts: SignOptions = {}): Hex {
  const signature = slh_dsa_sha2_128s.sign(asBytes(message), secretKey, {
    context: stringToBytes(SIGNING_CONTEXT[ctx]),
    ...(opts.randomized === false ? { extraEntropy: false as const } : {}),
  });
  return bytesToHex(signature);
}

/** Never throws: malformed input is just an invalid signature. */
export function pqVerify(signature: Hex, message: Uint8Array | Hex, publicKey: Hex, ctx: SigningContext): boolean {
  if (!isHex(signature, { strict: true }) || signature.length !== 2 + SLH_DSA.signatureBytes * 2) return false;
  if (!isPublicKey(publicKey)) return false;
  try {
    return slh_dsa_sha2_128s.verify(hexToBytes(signature), asBytes(message), hexToBytes(publicKey), {
      context: stringToBytes(SIGNING_CONTEXT[ctx]),
    });
  } catch {
    return false;
  }
}
