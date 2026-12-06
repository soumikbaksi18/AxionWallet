import { getAddress, type Address } from "viem";
import { keypairFromSeed, type PqKeypair } from "../src/index.js";

/** BIP-39 test mnemonic (all-zero entropy, 24 words). Never fund anything derived from it. */
export const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon " +
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";

export const USDC: Address = getAddress("0x1c7d4b196cb0c7b01d743fbc6116a902379c7238");
export const WETH: Address = getAddress("0xfff9976782d46cc05630d1f6ebab18b2324d6b14");
export const PEPE: Address = getAddress("0x00000000000000000000000000000000000000ee");
export const ACCOUNT: Address = getAddress("0x00000000000000000000000000000000000a5100");
export const ATTACKER: Address = getAddress("0x000000000000000000000000000000000000dead");

let cached: PqKeypair | undefined;
/** One fixed keypair for the suite; keygen takes ~100 ms. */
export function testKeypair(): PqKeypair {
  cached ??= keypairFromSeed(Uint8Array.from({ length: 48 }, (_, i) => i));
  return cached;
}
