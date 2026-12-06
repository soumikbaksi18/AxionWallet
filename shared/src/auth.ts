import { getAddress, isAddressEqual, stringToBytes, type Address, type Hex } from "viem";
import { isPublicKey, pqSign, pqVerify, type SignOptions } from "./keys.js";

/**
 * Sign-in for the backend: the server issues a challenge, the browser signs it with the
 * owner's SLH-DSA key under the `auth` context. No elliptic-curve key is involved.
 */
export type AuthChallenge = {
  /** Host the user is signing in to, e.g. `axion.example`. */
  domain: string;
  chainId: number;
  account: Address;
  publicKey: Hex;
  /** Server-issued, single use. */
  nonce: string;
  /** ISO 8601. */
  issuedAt: string;
  /** ISO 8601. */
  expiresAt: string;
};

const NONCE = /^[A-Za-z0-9]{16,128}$/;
const MAX_TTL_MS = 10 * 60 * 1000;

export function authMessage(c: AuthChallenge): string {
  return [
    `${c.domain} asks you to sign in with your Axion account:`,
    getAddress(c.account),
    "",
    "This signature proves you hold the post-quantum key. It cannot move funds.",
    "",
    `Public key: ${c.publicKey}`,
    `Chain ID: ${c.chainId}`,
    `Nonce: ${c.nonce}`,
    `Issued at: ${c.issuedAt}`,
    `Expires at: ${c.expiresAt}`,
  ].join("\n");
}

export function signAuth(c: AuthChallenge, secretKey: Uint8Array, opts?: SignOptions): Hex {
  return pqSign(stringToBytes(authMessage(c)), secretKey, "auth", opts);
}

export type AuthFailure = "BAD_FORMAT" | "WRONG_DOMAIN" | "NOT_YET_VALID" | "EXPIRED" | "WRONG_ACCOUNT" | "BAD_SIGNATURE";

/**
 * Checks shape, domain, time window, that the key owns the account, and the signature.
 * The caller must also check the nonce is one it issued and has not used.
 */
export function verifyAuth(
  c: AuthChallenge,
  signature: Hex,
  opts: { domain: string; now: Date; accountFor: (publicKey: Hex) => Address },
): { ok: true } | { ok: false; reason: AuthFailure } {
  const issued = Date.parse(c.issuedAt);
  const expires = Date.parse(c.expiresAt);
  if (!NONCE.test(c.nonce) || !isPublicKey(c.publicKey) || Number.isNaN(issued) || Number.isNaN(expires)) {
    return { ok: false, reason: "BAD_FORMAT" };
  }
  if (expires <= issued || expires - issued > MAX_TTL_MS) return { ok: false, reason: "BAD_FORMAT" };
  if (c.domain !== opts.domain) return { ok: false, reason: "WRONG_DOMAIN" };
  const now = opts.now.getTime();
  if (now < issued - 30_000) return { ok: false, reason: "NOT_YET_VALID" };
  if (now >= expires) return { ok: false, reason: "EXPIRED" };
  if (!isAddressEqual(opts.accountFor(c.publicKey), c.account)) return { ok: false, reason: "WRONG_ACCOUNT" };
  if (!pqVerify(signature, stringToBytes(authMessage(c)), c.publicKey, "auth")) return { ok: false, reason: "BAD_SIGNATURE" };
  return { ok: true };
}
