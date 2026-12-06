import { keccak256, stringToHex, type Address, type Hex } from "viem";
import type { IntentJson } from "./intent.js";

export type DecisionReceiptV1 = {
  version: 1;
  chainId: number;
  account: Address;
  proposal: Omit<IntentJson, "rationaleHash">;
  decidedAtMs: number;
  inputAsOfMs: number | null;
  planHash: Hex | null;
  strategy: string | null;
  model: string | null;
  source: "llm" | "fallback" | "probe" | "unknown";
  observedBlock: string;
  preflight: string;
  explanationHash: Hex;
};

/** Lowercase hex and ABI integers as decimal strings. The first tuple field is the domain. */
export function decisionReceiptDigest(r: DecisionReceiptV1): Hex {
  const p = r.proposal;
  return keccak256(stringToHex(JSON.stringify([
    "axion-decision-receipt-v1", r.version, r.chainId, r.account.toLowerCase(),
    p.agentNode.toLowerCase(), p.tokenIn.toLowerCase(), p.tokenOut.toLowerCase(),
    p.amountIn, p.minAmountOut, p.poolId.toLowerCase(), p.recipient.toLowerCase(),
    p.deadline, p.nonce, r.decidedAtMs, r.inputAsOfMs, r.planHash?.toLowerCase() ?? null,
    r.strategy, r.model, r.source, r.observedBlock, r.preflight, r.explanationHash.toLowerCase(),
  ])));
}
