/** SLH-DSA-SHA2-128s (FIPS 205), the only signature scheme an Axion account accepts. */
export const SLH_DSA = {
  name: "SLH-DSA-SHA2-128s",
  publicKeyBytes: 32,
  secretKeyBytes: 64,
  seedBytes: 48,
  signatureBytes: 7856,
} as const;

/**
 * FIPS 205 context strings. Each kind of message is signed under its own context, so a
 * signature made for one purpose can never be replayed as another. The account contract
 * hard-codes the same strings.
 */
export const SIGNING_CONTEXT = {
  intent: "axion.intent.v1",
  auth: "axion.auth.v1",
  erc1271: "axion.1271.v1",
} as const;

export type SigningContext = keyof typeof SIGNING_CONTEXT;

/** Mnemonic → HKDF-SHA256 → 48 bytes (SK.seed ‖ SK.prf ‖ PK.seed). */
export const KDF = {
  salt: "axion-wallet",
  ownerInfo: "axion/slh-dsa-sha2-128s/owner/v1",
} as const;

/** EIP-712 domain name and version. chainId and the account address complete the domain. */
export const DOMAIN = { name: "Axion", version: "1" } as const;

export const SECONDS_PER_DAY = 86_400n;
export const SECONDS_PER_HOUR = 3_600n;
export const BPS = 10_000n;
