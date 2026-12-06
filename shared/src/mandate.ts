import { decodeAbiParameters, encodeAbiParameters, getAddress, isAddressEqual, parseUnits, type Address, type Hex } from "viem";
import { SECONDS_PER_DAY } from "./constants.js";

/**
 * The agent's limits, ABI-encoded into its `axion.policy` ENS record. Only the owner can
 * write it. Amounts are in base-token units (USDC, 6 decimals), so caps need no oracle.
 */
export type Mandate = {
  /** What the agent spends, and what it may always sell back into. */
  baseToken: Address;
  /** Tokens the agent may buy with the base token. */
  tokens: Address[];
  /** The one Uniswap v4 pool the agent may use. */
  poolId: Hex;
  /** Base token the agent may spend on buys per UTC day. Sells back to base are exempt. */
  dailyCap: bigint;
  /** Most base token the agent may have out in other tokens at once. The rest of the account is untouchable. */
  allocationCap: bigint;
  /** Largest gap allowed between the oracle's expected output and the intent's minAmountOut. */
  maxSlippageBps: number;
  /** Unix seconds. After this, every agent intent is rejected. */
  expiresAt: bigint;
  /** Executed agent actions per clock hour. 0 means no limit. */
  maxActionsPerHour: number;
};

export const MANDATE_FIELDS = [
  { name: "baseToken", type: "address" },
  { name: "tokens", type: "address[]" },
  { name: "poolId", type: "bytes32" },
  { name: "dailyCap", type: "uint256" },
  { name: "allocationCap", type: "uint256" },
  { name: "maxSlippageBps", type: "uint16" },
  { name: "expiresAt", type: "uint64" },
  { name: "maxActionsPerHour", type: "uint16" },
] as const;

const MANDATE_TUPLE = [{ type: "tuple", components: MANDATE_FIELDS }] as const;

/** Hard bounds the UI and backend enforce before an owner can sign a mandate. */
export const MANDATE_LIMITS = {
  maxSlippageBps: 500,
  maxActionsPerHour: 60,
  maxExpiryDays: 90,
  maxTokens: 8,
} as const;

export function encodeMandate(m: Mandate): Hex {
  return encodeAbiParameters(MANDATE_TUPLE, [m]);
}

export function decodeMandate(data: Hex): Mandate {
  const [d] = decodeAbiParameters(MANDATE_TUPLE, data);
  return { ...d, tokens: [...d.tokens] };
}

/** Returns human-readable problems; an empty list means the mandate is valid. */
export function validateMandate(m: Mandate, now: bigint): string[] {
  const errors: string[] = [];
  if (m.tokens.length === 0) errors.push("Allow at least one token besides the base token.");
  if (m.tokens.length > MANDATE_LIMITS.maxTokens) errors.push(`Allow at most ${MANDATE_LIMITS.maxTokens} tokens.`);
  if (m.tokens.some((t) => isAddressEqual(t, m.baseToken))) errors.push("The base token cannot also be a buy token.");
  if (new Set(m.tokens.map((t) => t.toLowerCase())).size !== m.tokens.length) errors.push("Tokens must not repeat.");
  if (m.dailyCap <= 0n) errors.push("Daily cap must be above zero.");
  if (m.allocationCap <= 0n) errors.push("Allocation cap must be above zero.");
  if (m.dailyCap > m.allocationCap) errors.push("Daily cap cannot exceed the allocation cap.");
  if (m.maxSlippageBps < 1 || m.maxSlippageBps > MANDATE_LIMITS.maxSlippageBps) {
    errors.push(`Max slippage must be between 0.01% and ${MANDATE_LIMITS.maxSlippageBps / 100}%.`);
  }
  if (m.expiresAt <= now) errors.push("Expiry must be in the future.");
  if (m.expiresAt > now + BigInt(MANDATE_LIMITS.maxExpiryDays) * SECONDS_PER_DAY) {
    errors.push(`Expiry can be at most ${MANDATE_LIMITS.maxExpiryDays} days away.`);
  }
  if (m.maxActionsPerHour < 0 || m.maxActionsPerHour > MANDATE_LIMITS.maxActionsPerHour) {
    errors.push(`Actions per hour must be between 0 (no limit) and ${MANDATE_LIMITS.maxActionsPerHour}.`);
  }
  return errors;
}

/** $50/day, $250 allocation, 1% slippage, 7 days, 6 actions an hour. */
export function defaultMandate(p: {
  baseToken: Address;
  tokens: Address[];
  poolId: Hex;
  now: bigint;
  baseDecimals?: number;
}): Mandate {
  const d = p.baseDecimals ?? 6;
  return {
    baseToken: getAddress(p.baseToken),
    tokens: p.tokens.map((t) => getAddress(t)),
    poolId: p.poolId,
    dailyCap: parseUnits("50", d),
    allocationCap: parseUnits("250", d),
    maxSlippageBps: 100,
    expiresAt: p.now + 7n * SECONDS_PER_DAY,
    maxActionsPerHour: 6,
  };
}
