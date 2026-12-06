import { generateMnemonic, mnemonicToSeedWebcrypto, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

/**
 * Key material for the owner's SLH-DSA-SHA2-128s key.
 *
 * Real today: 24-word mnemonic, HKDF-SHA256 to 48 bytes (SK.seed, SK.prf, PK.seed),
 * PBKDF2 + AES-GCM vault in the browser.
 * Simulated until the Rust/WASM module lands: PK.root (the hypertree root) and the
 * CREATE2 address, which use SHA-256 here instead of the real derivation.
 */

export const SIG_BYTES = 7856;
export const PBKDF2_ITERATIONS = 600_000;

export type SeedMaterial = { skSeed: string; skPrf: string; pkSeed: string };

const enc = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toB64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomHex(bytes: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function newMnemonic(): string {
  return generateMnemonic(wordlist, 256);
}

export function isValidMnemonic(phrase: string): boolean {
  return validateMnemonic(normalizePhrase(phrase), wordlist);
}

export function normalizePhrase(phrase: string): string {
  return phrase.trim().toLowerCase().split(/\s+/).join(" ");
}

export function pickConfirmIndexes(count = 3, total = 24): number[] {
  const picked = new Set<number>();
  const rand = crypto.getRandomValues(new Uint32Array(count * 4));
  for (const r of rand) {
    picked.add(r % total);
    if (picked.size === count) break;
  }
  return [...picked].sort((a, b) => a - b);
}

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

export async function deriveSeedMaterial(phrase: string): Promise<SeedMaterial> {
  const bip39Seed = await mnemonicToSeedWebcrypto(normalizePhrase(phrase));
  const ikm = await crypto.subtle.importKey("raw", new Uint8Array(bip39Seed), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode("axion-wallet"),
      info: enc.encode("axion/slh-dsa-sha2-128s/owner/v1"),
    },
    ikm,
    48 * 8,
  );
  const bytes = new Uint8Array(bits);
  return {
    skSeed: toHex(bytes.slice(0, 16)),
    skPrf: toHex(bytes.slice(16, 32)),
    pkSeed: toHex(bytes.slice(32, 48)),
  };
}

/** PK = PK.seed || PK.root (32 bytes). PK.root is simulated until the WASM keygen is wired in. */
export async function publicKeyFrom(seed: SeedMaterial): Promise<string> {
  const root = await sha256(fromHex(seed.skSeed + seed.pkSeed));
  return "0x" + seed.pkSeed + toHex(root.slice(0, 16));
}

/** Stand-in for the factory's CREATE2 address (the real one uses keccak256 over the init code). */
export async function accountAddressFrom(pqPub: string): Promise<string> {
  const digest = await sha256(new Uint8Array([...enc.encode("axion.factory.v1"), ...fromHex(pqPub.slice(2))]));
  return "0x" + toHex(digest.slice(12));
}

export type Vault = { salt: string; iv: string; ct: string; iterations: number };

async function vaultKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealPhrase(phrase: string, password: string): Promise<Vault> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await vaultKey(password, salt, PBKDF2_ITERATIONS);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(normalizePhrase(phrase))));
  return { salt: toB64(salt), iv: toB64(iv), ct: toB64(ct), iterations: PBKDF2_ITERATIONS };
}

/** Throws if the password is wrong (AES-GCM authentication fails). */
export async function openPhrase(vault: Vault, password: string): Promise<string> {
  const key = await vaultKey(password, fromB64(vault.salt), vault.iterations);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(vault.iv) }, key, fromB64(vault.ct));
  return new TextDecoder().decode(pt);
}

export function short(hex: string, head = 6, tail = 4): string {
  if (hex.length <= head + tail + 2) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}
