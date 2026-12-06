import { formatUnits, getAddress, isAddressEqual, type Address } from "viem";
import { BPS, SECONDS_PER_DAY, SECONDS_PER_HOUR } from "./constants.js";
import type { Intent } from "./intent.js";
import type { Mandate } from "./mandate.js";

/**
 * Mirror of the checks AxionAccount runs on every agent intent, in the same order.
 * The contract is the source of truth. This copy lets the backend refuse an intent
 * before paying gas, and lets the UI explain a verdict.
 *
 * A bad signature or a wrong nonce reverts on-chain: anyone could forge those, so they must
 * not cost the account an event. Everything below is a signed intent that broke a rule;
 * the account emits `Rejected(code)` and keeps it on-chain.
 */

/** On-chain id = index + 1 (0 means none). Append only: the Solidity enum uses the same order. */
export const REJECT_CODES = [
  "STATUS_PAUSED",
  "STATUS_REVOKED",
  "MANDATE_EXPIRED",
  "DEADLINE",
  "TOKEN_NOT_ALLOWED",
  "POOL_NOT_ALLOWED",
  "RECIPIENT_NOT_ACCOUNT",
  "RATE_LIMIT",
  "DAILY_CAP",
  "ALLOCATION_CAP",
  "SLIPPAGE",
] as const;

export type RejectCode = (typeof REJECT_CODES)[number];

export function rejectCodeId(code: RejectCode): number {
  return REJECT_CODES.indexOf(code) + 1;
}

export function rejectCodeFromId(id: number): RejectCode | undefined {
  return REJECT_CODES[id - 1];
}

export const REASON: Record<RejectCode, string> = {
  STATUS_PAUSED: "Agent is paused in ENS",
  STATUS_REVOKED: "Agent key revoked in ENS",
  MANDATE_EXPIRED: "Mandate expired",
  DEADLINE: "Intent deadline passed",
  TOKEN_NOT_ALLOWED: "Token not on the whitelist",
  POOL_NOT_ALLOWED: "Pool not on the whitelist",
  RECIPIENT_NOT_ACCOUNT: "Recipient is not this account",
  RATE_LIMIT: "Too many actions this hour",
  DAILY_CAP: "Daily cap exceeded",
  ALLOCATION_CAP: "Allocation cap exceeded",
  SLIPPAGE: "minAmountOut below the oracle floor",
};

/**
 * MITRE ATLAS techniques a rejection is consistent with. The contract sees the violation,
 * not the cause, so the UI says "consistent with", never "caused by".
 * Confirm each id on atlas.mitre.org before submission.
 */
export const ATLAS: Partial<Record<RejectCode, { id: string; name: string }>> = {
  RECIPIENT_NOT_ACCOUNT: { id: "AML.T0051", name: "LLM Prompt Injection" },
  TOKEN_NOT_ALLOWED: { id: "AML.T0051", name: "LLM Prompt Injection" },
  POOL_NOT_ALLOWED: { id: "AML.T0051", name: "LLM Prompt Injection" },
  SLIPPAGE: { id: "AML.T0051", name: "LLM Prompt Injection" },
  DAILY_CAP: { id: "AML.T0054", name: "LLM Jailbreak" },
  ALLOCATION_CAP: { id: "AML.T0054", name: "LLM Jailbreak" },
};

export type AgentStatus = "active" | "paused" | "revoked";

/** Per-agent counters the account keeps in storage. */
export type Ledger = {
  /** UTC day number (unix seconds / 86400) that `spentToday` belongs to. */
  day: bigint;
  spentToday: bigint;
  /** Base token currently out in other tokens. Rises on buys, falls on sells. */
  deployed: bigint;
  /** Hour number (unix seconds / 3600) that `actionsThisHour` belongs to. */
  hour: bigint;
  actionsThisHour: number;
};

export const EMPTY_LEDGER: Ledger = { day: 0n, spentToday: 0n, deployed: 0n, hour: 0n, actionsThisHour: 0 };

/** Resets the daily and hourly counters when their window has passed. */
export function rollLedger(ledger: Ledger, now: bigint): Ledger {
  const day = now / SECONDS_PER_DAY;
  const hour = now / SECONDS_PER_HOUR;
  return {
    ...ledger,
    day,
    spentToday: ledger.day === day ? ledger.spentToday : 0n,
    hour,
    actionsThisHour: ledger.hour === hour ? ledger.actionsThisHour : 0,
  };
}

/** buy: base → allowed token. sell: allowed token → base. Anything else is not allowed. */
export type Direction = "buy" | "sell";

export function directionOf(intent: Pick<Intent, "tokenIn" | "tokenOut">, mandate: Mandate): Direction | undefined {
  const allowed = (t: Address) => mandate.tokens.some((x) => isAddressEqual(x, t));
  if (isAddressEqual(intent.tokenIn, mandate.baseToken) && allowed(intent.tokenOut)) return "buy";
  if (isAddressEqual(intent.tokenOut, mandate.baseToken) && allowed(intent.tokenIn)) return "sell";
  return undefined;
}

/** Lowest minAmountOut the account accepts: the oracle quote less the mandate's slippage. */
export function oracleFloor(oracleAmountOut: bigint, maxSlippageBps: number): bigint {
  return (oracleAmountOut * (BPS - BigInt(maxSlippageBps))) / BPS;
}

export type PolicyInput = {
  intent: Intent;
  mandate: Mandate;
  status: AgentStatus;
  account: Address;
  /** Unix seconds (block.timestamp on-chain). */
  now: bigint;
  ledger: Ledger;
  /** What the oracle says `amountIn` of tokenIn is worth in tokenOut units. */
  oracleAmountOut: bigint;
};

export type Check = { code: RejectCode; label: string; ok: boolean; detail: string };

export type Verdict =
  | { ok: true; direction: Direction; checks: Check[] }
  | { ok: false; code: RejectCode; direction: Direction | undefined; checks: Check[] };

export type FormatOptions = {
  baseDecimals?: number;
  symbol?: (token: Address) => string;
};

/**
 * Runs every check and reports all of them, so the UI can show the full list.
 * The verdict's code is the first failure: the one the contract emits.
 */
export function evaluate(input: PolicyInput, fmt: FormatOptions = {}): Verdict {
  const { intent, mandate, status, account, now } = input;
  const ledger = rollLedger(input.ledger, now);
  const decimals = fmt.baseDecimals ?? 6;
  const sym = fmt.symbol ?? ((t: Address) => `${getAddress(t).slice(0, 8)}…`);
  const usd = (v: bigint) => `$${Number(formatUnits(v, decimals)).toFixed(2)}`;
  const direction = directionOf(intent, mandate);
  const buy = direction === "buy";

  const checks: Check[] = [];
  const add = (code: RejectCode, label: string, ok: boolean, detail: string) => checks.push({ code, label, ok, detail });

  add(
    status === "revoked" ? "STATUS_REVOKED" : "STATUS_PAUSED",
    "Agent status",
    status === "active",
    `axion.status = ${status}`,
  );
  add("MANDATE_EXPIRED", "Mandate expiry", now < mandate.expiresAt, now < mandate.expiresAt ? "Within expiry" : "Expired");
  add("DEADLINE", "Intent deadline", now <= intent.deadline, `${intent.deadline - now}s left`);
  add("TOKEN_NOT_ALLOWED", "Token whitelist", direction !== undefined, `${sym(intent.tokenIn)} → ${sym(intent.tokenOut)}`);
  add("POOL_NOT_ALLOWED", "Pool whitelist", intent.poolId.toLowerCase() === mandate.poolId.toLowerCase(), intent.poolId.slice(0, 18) + "…");
  const recipientOk = isAddressEqual(intent.recipient, account);
  add(
    "RECIPIENT_NOT_ACCOUNT",
    "recipient == account",
    recipientOk,
    recipientOk ? "Output returns to this account" : `Tried ${getAddress(intent.recipient).slice(0, 10)}…`,
  );
  const limit = mandate.maxActionsPerHour;
  add(
    "RATE_LIMIT",
    "Actions this hour",
    limit === 0 || ledger.actionsThisHour < limit,
    limit === 0 ? "No limit" : `${ledger.actionsThisHour} of ${limit} used`,
  );
  const spent = ledger.spentToday + (buy ? intent.amountIn : 0n);
  add(
    "DAILY_CAP",
    "Daily cap",
    !buy || spent <= mandate.dailyCap,
    buy ? `${usd(spent)} of ${usd(mandate.dailyCap)}` : "Sells back to base are exempt",
  );
  const deployed = ledger.deployed + (buy ? intent.amountIn : 0n);
  add(
    "ALLOCATION_CAP",
    "Allocation cap",
    !buy || deployed <= mandate.allocationCap,
    buy ? `${usd(deployed)} of ${usd(mandate.allocationCap)} deployed` : "Sells reduce exposure",
  );
  const floor = oracleFloor(input.oracleAmountOut, mandate.maxSlippageBps);
  add(
    "SLIPPAGE",
    "minAmountOut vs oracle",
    intent.minAmountOut >= floor,
    `floor ${floor} at ${(mandate.maxSlippageBps / 100).toFixed(2)}%`,
  );

  const failed = checks.find((c) => !c.ok);
  if (failed) return { ok: false, code: failed.code, direction, checks };
  return { ok: true, direction: direction!, checks };
}

/** Counters after an executed swap. `amountOut` is what the pool actually returned. */
export function applyExecution(
  ledger: Ledger,
  e: { direction: Direction; amountIn: bigint; amountOut: bigint; now: bigint },
): Ledger {
  const l = rollLedger(ledger, e.now);
  if (e.direction === "buy") {
    return { ...l, spentToday: l.spentToday + e.amountIn, deployed: l.deployed + e.amountIn, actionsThisHour: l.actionsThisHour + 1 };
  }
  const back = e.amountOut > l.deployed ? l.deployed : e.amountOut;
  return { ...l, deployed: l.deployed - back, actionsThisHour: l.actionsThisHour + 1 };
}
