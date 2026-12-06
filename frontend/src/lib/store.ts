import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Vault } from "./pq";
import type { AgentStatus, Check, Intent, Mandate, RejectCode } from "./policy";

export type Wallet = {
  label: string;
  ens: string;
  address: string;
  pqPub: string;
  vault: Vault;
  createdAt: number;
  deployTx: string;
};

export type Agent = {
  ens: string;
  pqPub: string;
  status: AgentStatus;
  mandate: Mandate;
  createdAt: number;
  expiresAt: number;
  publishedTx: string;
};

export type FeedItem = {
  id: string;
  at: number;
  actor: "agent" | "owner";
  verdict: "executed" | "rejected";
  summary: string;
  intent: Intent;
  code?: RejectCode;
  checks: Check[];
  tx: string;
  gasUsed: number;
};

export type ScoreState = {
  tier: "unscored" | "A" | "B" | "slashed";
  final: boolean;
  feeBps: number | null;
};

type Balances = { USDC: number; WETH: number };

type State = {
  wallet: Wallet | null;
  agent: Agent | null;
  feed: FeedItem[];
  balances: Balances;
  spent: { day: string; usd: number };
  score: ScoreState;
  unlocked: boolean;
  setWallet: (wallet: Wallet) => void;
  unlock: () => void;
  lock: () => void;
  forget: () => void;
  setAgent: (agent: Agent | null) => void;
  setAgentStatus: (status: Agent["status"]) => void;
  record: (item: FeedItem, day: string) => void;
  setScore: (score: ScoreState) => void;
};

export const ETH_USD = 3412.55;
export const STARTING_BALANCES: Balances = { USDC: 2500, WETH: 0.52 };

const initial = {
  wallet: null,
  agent: null,
  feed: [] as FeedItem[],
  balances: STARTING_BALANCES,
  spent: { day: "", usd: 0 },
  score: { tier: "unscored", final: false, feeBps: 30 } as ScoreState,
  unlocked: false,
};

export const useAxion = create<State>()(
  persist(
    (set) => ({
      ...initial,
      setWallet: (wallet) => {
        markSession(true);
        set({ wallet, unlocked: true });
      },
      unlock: () => {
        markSession(true);
        set({ unlocked: true });
      },
      lock: () => {
        markSession(false);
        set({ unlocked: false });
      },
      forget: () => {
        markSession(false);
        set({ ...initial });
      },
      setAgent: (agent) => set({ agent }),
      setAgentStatus: (status) => set((s) => (s.agent ? { agent: { ...s.agent, status } } : {})),
      setScore: (score) => set({ score }),
      record: (item, day) =>
        set((s) => {
          const spent = s.spent.day === day ? s.spent : { day, usd: 0 };
          let balances = s.balances;
          if (item.verdict === "executed") {
            const { tokenIn, amountUsd } = item.intent;
            const feeBps = s.score.feeBps ?? 30;
            const out = amountUsd * (1 - feeBps / 10_000);
            balances =
              tokenIn === "USDC"
                ? { USDC: s.balances.USDC - amountUsd, WETH: s.balances.WETH + out / ETH_USD }
                : { USDC: s.balances.USDC + out, WETH: s.balances.WETH - amountUsd / ETH_USD };
          }
          return {
            feed: [item, ...s.feed].slice(0, 80),
            balances,
            spent:
              item.verdict === "executed" && item.actor === "agent"
                ? { day, usd: spent.usd + item.intent.amountUsd }
                : spent,
          };
        }),
    }),
    {
      name: "axion-wallet",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      onRehydrateStorage: () => () => restoreSession(),
      partialize: ({ wallet, agent, feed, balances, spent, score }) => ({ wallet, agent, feed, balances, spent, score }),
    },
  ),
);

const SESSION_KEY = "axion-session";

/** Keeps the wallet unlocked across reloads in this tab only; closing the tab locks it. */
function markSession(on: boolean) {
  if (typeof sessionStorage === "undefined") return;
  if (on) sessionStorage.setItem(SESSION_KEY, "1");
  else sessionStorage.removeItem(SESSION_KEY);
}

export function restoreSession() {
  if (sessionStorage.getItem(SESSION_KEY) === "1" && useAxion.getState().wallet) useAxion.setState({ unlocked: true });
}

export function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function usd(n: number, digits = 2): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}
