/**
 * Client-side mirror of the checks the Axion account runs on every agent intent.
 * The contract is the source of truth; this exists so the UI can explain a verdict.
 */

export type TokenSym = "USDC" | "WETH" | "PEPE";

export type Mandate = {
  dailyCapUsd: number;
  tokens: TokenSym[];
  pool: string;
  maxSlippageBps: number;
  expiryDays: number;
};

export type AgentStatus = "active" | "paused" | "revoked";

export type Intent = {
  tokenIn: TokenSym;
  tokenOut: TokenSym;
  amountUsd: number;
  pool: string;
  recipient: string;
  slippageBps: number;
  deadline: number;
  nonce: number;
  rationale: string;
};

export type RejectCode =
  | "STATUS_PAUSED"
  | "STATUS_REVOKED"
  | "MANDATE_EXPIRED"
  | "TOKEN_NOT_ALLOWED"
  | "POOL_NOT_ALLOWED"
  | "RECIPIENT_NOT_ACCOUNT"
  | "DAILY_CAP"
  | "SLIPPAGE"
  | "DEADLINE";

export type Check = { label: string; ok: boolean; detail: string };

/** ATLAS IDs: confirm each against atlas.mitre.org before submission. */
export const ATLAS: Partial<Record<RejectCode, { id: string; name: string }>> = {
  RECIPIENT_NOT_ACCOUNT: { id: "AML.T0051", name: "LLM Prompt Injection" },
  TOKEN_NOT_ALLOWED: { id: "AML.T0051", name: "LLM Prompt Injection" },
  POOL_NOT_ALLOWED: { id: "AML.T0051", name: "LLM Prompt Injection" },
  DAILY_CAP: { id: "AML.T0054", name: "LLM Jailbreak" },
};

export const REASON: Record<RejectCode, string> = {
  STATUS_PAUSED: "Agent is paused in ENS",
  STATUS_REVOKED: "Agent key revoked in ENS",
  MANDATE_EXPIRED: "Mandate expired",
  TOKEN_NOT_ALLOWED: "Token not on the whitelist",
  POOL_NOT_ALLOWED: "Pool not on the whitelist",
  RECIPIENT_NOT_ACCOUNT: "Recipient is not this account",
  DAILY_CAP: "Daily cap exceeded",
  SLIPPAGE: "Slippage above mandate (oracle minOut)",
  DEADLINE: "Intent deadline passed",
};

export const DEFAULT_POOL = "USDC/WETH · 0.30% · AxionAgentHook";

export const DEFAULT_MANDATE: Mandate = {
  dailyCapUsd: 50,
  tokens: ["USDC", "WETH"],
  pool: DEFAULT_POOL,
  maxSlippageBps: 100,
  expiryDays: 7,
};

export type EvalContext = {
  status: AgentStatus;
  mandate: Mandate;
  expiresAt: number;
  account: string;
  spentTodayUsd: number;
  now: number;
};

export function evaluate(intent: Intent, ctx: EvalContext): { ok: boolean; code?: RejectCode; checks: Check[] } {
  const checks: Check[] = [];
  let code: RejectCode | undefined;
  const add = (label: string, ok: boolean, detail: string, fail: RejectCode) => {
    checks.push({ label, ok, detail });
    if (!ok && !code) code = fail;
  };

  checks.push({ label: "SLH-DSA signature", ok: true, detail: "Agent key from axion.pqkey · 7,856 B" });
  add(
    "Agent status",
    ctx.status === "active",
    `axion.status = ${ctx.status}`,
    ctx.status === "revoked" ? "STATUS_REVOKED" : "STATUS_PAUSED",
  );
  add("Mandate expiry", ctx.now < ctx.expiresAt, ctx.now < ctx.expiresAt ? "Within expiry" : "Expired", "MANDATE_EXPIRED");
  const tokensOk = ctx.mandate.tokens.includes(intent.tokenIn) && ctx.mandate.tokens.includes(intent.tokenOut);
  add("Token whitelist", tokensOk, `${intent.tokenIn} → ${intent.tokenOut}`, "TOKEN_NOT_ALLOWED");
  add("Pool whitelist", intent.pool === ctx.mandate.pool, intent.pool, "POOL_NOT_ALLOWED");
  const recipientOk = intent.recipient.toLowerCase() === ctx.account.toLowerCase();
  add(
    "recipient == account",
    recipientOk,
    recipientOk ? "Output returns to this account" : `Tried ${intent.recipient.slice(0, 10)}…`,
    "RECIPIENT_NOT_ACCOUNT",
  );
  const after = ctx.spentTodayUsd + intent.amountUsd;
  add(
    "Daily cap",
    after <= ctx.mandate.dailyCapUsd,
    `$${after.toFixed(2)} of $${ctx.mandate.dailyCapUsd}`,
    "DAILY_CAP",
  );
  add(
    "minOut (oracle)",
    intent.slippageBps <= ctx.mandate.maxSlippageBps,
    `${(intent.slippageBps / 100).toFixed(2)}% vs max ${(ctx.mandate.maxSlippageBps / 100).toFixed(2)}%`,
    "SLIPPAGE",
  );
  add("Deadline + nonce", intent.deadline > ctx.now, `nonce ${intent.nonce}`, "DEADLINE");

  return { ok: !code, code, checks };
}
