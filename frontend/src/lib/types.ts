import type { CallJson, IntentJson, RejectCode } from "@axion/shared";
import type { Address, Hex } from "viem";

/** Shapes the backend returns. */

export type ChainConfig = {
  live: boolean;
  chainId: number;
  factory: Address;
  implementation: Address;
  relayer: Address | null;
  faucet: boolean;
  deployment: {
    rootName: string;
    usdc: Address;
    weth: Address;
    poolId: Hex;
    resolver: Address;
    ens: Address;
    oracleKind: string;
    verifier?: Address;
    /** An RPC the browser may call directly; never the backend's private one. */
    publicRpcUrl?: string | null;
  } | null;
};

export type AccountInfo = {
  address: Address;
  publicKey: Hex;
  label: string | null;
  ensName: string | null;
  deployTx: Hex | null;
  live: boolean;
  deployed: boolean;
  ownerNonce?: string;
  ethUsd?: number | null;
  balances?: { usdc: { raw: string; amount: number }; weth: { raw: string; amount: number } };
};

export type AgentConfig = {
  dailyCapUsd: number;
  allocationUsd: number;
  maxSlippageBps: number;
  expiresAt: number;
  maxActionsPerHour: number;
};

/** `demo` is the server's key; `model` picks one of its models (default: the server's). */
export type ModelRef = { kind: "demo"; model?: string } | { kind: "key"; keyId: string };

export type Backtest = {
  bars: number;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  maxDrawdownPct: number;
  sharpe: number;
  trades: number;
  winRatePct: number;
  exposurePct: number;
  equity: [number, number][];
};

export type Plan = {
  strategy: string;
  params: Record<string, number>;
  stopAtr: number;
  takeProfitAtr: number;
  sizeFraction: number;
  confidence: number;
  rationale: string;
  source: "llm" | "fallback";
  model: string;
  adjustments: string[];
  fallbackReason?: string;
  createdAt: number;
  regime: { label: string; trend: string; price: number; adx: number; volAnnualPct: number; change24hPct: number };
  backtest: Backtest;
  timeframe: string;
};

export type AgentState = {
  cashUsd: number;
  nonce: number;
  pausedReason?: string;
  breakers: { tripped?: string; dayLossUsd: number; consecutiveLosses: number };
  ledger: { spentToday: string; deployed: string; actionsThisHour: number };
};

export type AgentStatus = "draft" | "active" | "paused" | "revoked";

export type Agent = {
  id: string;
  account: Address;
  name: string;
  status: AgentStatus;
  mode: "paper" | "live";
  timeframe: string;
  config: AgentConfig;
  model: ModelRef;
  plan: Plan | null;
  state: AgentState;
  ensLabel: string;
  agentNode: Hex | null;
  agentPublicKey: Hex | null;
  liveAt: number | null;
  createdAt: string;
};

export type Position = {
  id: number;
  openedAt: number;
  entryPrice: number;
  qty: number;
  costUsd: number;
  stop: number;
  takeProfit: number;
  closedAt: number | null;
  exitPrice: number | null;
  proceedsUsd: number | null;
  pnlUsd: number | null;
  exitReason: string | null;
};

export type AgentDetail = Agent & {
  openPosition: Position | null;
  markPrice: number | null;
  stats: {
    trades: number;
    wins: number;
    realizedPnlUsd: number;
    avgWinUsd: number;
    avgLossUsd: number;
    winRatePct: number;
    equityUsd: number;
    unrealizedPnlUsd: number;
  };
};

export type Check = { code: RejectCode; label: string; ok: boolean; detail: string };

export type Decision = {
  id: number;
  agentId: string;
  at: number;
  kind: "plan" | "entry" | "exit" | "rejected" | "skipped" | "supervisor" | "breaker" | "data" | "status" | "chain";
  verdict: "executed" | "rejected" | "info";
  summary: string;
  code: RejectCode | null;
  rationale: string | null;
  rationaleHash: Hex | null;
  data: {
    intent?: IntentJson;
    checks?: Check[];
    tx?: Hex;
    [k: string]: unknown;
  } | null;
};

export type Page<T> = { items: T[]; nextBefore: number | null };

/** An owner batch the server prepared; the browser checks it, then signs its digest. */
export type PreparedBatch = {
  calls: CallJson[];
  nonce: string;
  deadline: string;
  digest: Hex;
  chainId: number;
};

export type LlmKey = {
  id: string;
  provider: string;
  label: string;
  model: string;
  baseUrl: string;
  hint: string;
  lastCheckedAt: number | null;
  createdAt: number;
};

export type Providers = {
  providers: { id: string; name: string; baseUrl?: string; models: string[]; needsBaseUrl: boolean }[];
  demo: {
    available: boolean;
    model: string | null;
    defaultModel?: string | null;
    models?: ServerModel[];
    used?: number;
    limit?: number;
  };
};

/** A model the server's provider offers; `usable` is false when its key has no access. */
export type ServerModel = {
  id: string;
  name: string;
  ownedBy: string | null;
  contextLength: number | null;
  vision: boolean;
  reasoning: boolean;
  beta: boolean;
  usable: boolean;
};

export type ChainEvent = {
  id: number;
  blockNumber: number;
  txHash: Hex;
  address: Address;
  name: string;
  args: Record<string, unknown>;
  at: number;
};

export type ChainTx = {
  id: number;
  kind: string;
  status: "pending" | "sent" | "confirmed" | "reverted" | "failed";
  hash: Hex | null;
  error: string | null;
  gasUsed: number | null;
  blockNumber: number | null;
  createdAt: number;
};

export type PairQuote = {
  pair: string;
  tvSymbol: string;
  price: number;
  change24hPct: number;
  high24h: number | null;
  low24h: number | null;
  volume24hUsd: number | null;
  source: "binance" | "twelvedata";
  at: number;
};

export type MarketOverview = {
  pair: PairQuote | null;
  tape: { symbol: string; priceUsd: number; change24hPct: number }[];
};

export type NewsHeadline = {
  title: string;
  source: string;
  url?: string;
  publishedAt: number;
  score: number;
  label: "up" | "down" | "neutral";
  impact: number;
};

export type NewsSnapshot = {
  score: number;
  label: "bullish" | "bearish" | "neutral";
  impact: number;
  count: number;
  bullish: number;
  bearish: number;
  source: "newsapi" | "newsdata" | "none";
  headlines: NewsHeadline[];
};
