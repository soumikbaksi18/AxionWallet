import { REASON as SHARED_REASON, type RejectCode } from "@axion/shared";

/** Reject codes and their reasons come from @axion/shared, the same table the contract uses. */
export type { RejectCode };
export const REASON: Record<RejectCode, string> = SHARED_REASON;

export type AgentStatus = "active" | "paused" | "revoked";

/** ATLAS IDs: confirm each against atlas.mitre.org before submission. */
export const ATLAS: Partial<Record<RejectCode, { id: string; name: string }>> = {
  RECIPIENT_NOT_ACCOUNT: { id: "AML.T0051", name: "LLM Prompt Injection" },
  TOKEN_NOT_ALLOWED: { id: "AML.T0051", name: "LLM Prompt Injection" },
  POOL_NOT_ALLOWED: { id: "AML.T0051", name: "LLM Prompt Injection" },
  DAILY_CAP: { id: "AML.T0054", name: "LLM Jailbreak" },
  ALLOCATION_CAP: { id: "AML.T0054", name: "LLM Jailbreak" },
};
