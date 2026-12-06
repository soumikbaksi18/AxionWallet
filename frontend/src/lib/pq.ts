import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

/**
 * The recovery phrase and its vault. The phrase (24 words) derives the owner's
 * SLH-DSA-SHA2-128s key in the signing worker (@axion/shared: BIP-39 → HKDF-SHA256 → keygen);
 * here it is generated, checked, and sealed in this browser with PBKDF2 + AES-GCM.
 */

export const SIG_BYTES = 7856;
export const PBKDF2_ITERATIONS = 600_000;

const enc = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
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
