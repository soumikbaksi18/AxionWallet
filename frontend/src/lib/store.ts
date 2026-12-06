import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Vault } from "./pq";
import type { AgentStatus } from "./policy";

/**
 * What this browser keeps between visits: the encrypted vault and the account it opens. Funds,
 * agents and activity come from the server and the chain; the secret key is only ever in
 * memory (see session.ts).
 */
export type Wallet = {
  label: string;
  ens: string;
  address: string;
  pqPub: string;
  vault: Vault;
  createdAt: number;
  deployTx: string | null;
};

/** The live agent's public face, cached for the verifier page. */
export type AgentSummary = {
  ens: string;
  pqPub: string;
  status: AgentStatus;
  mandate: { dailyCapUsd: number; tokens: string[]; maxSlippageBps: number; expiryDays: number };
};

export type ScoreState = {
  tier: "unscored" | "A" | "B" | "slashed";
  final: boolean;
  feeBps: number | null;
};

type State = {
  wallet: Wallet | null;
  agent: AgentSummary | null;
  score: ScoreState;
  setWallet: (wallet: Wallet) => void;
  setAgent: (agent: AgentSummary | null) => void;
  setScore: (score: ScoreState) => void;
  forget: () => void;
};

const initial = {
  wallet: null,
  agent: null,
  score: { tier: "unscored", final: false, feeBps: 30 } as ScoreState,
};

export const useAxion = create<State>()(
  persist(
    (set) => ({
      ...initial,
      setWallet: (wallet) => set({ wallet }),
      setAgent: (agent) => set({ agent }),
      setScore: (score) => set({ score }),
      forget: () => set({ ...initial }),
    }),
    {
      name: "axion-wallet",
      version: 2,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      // Version 1 kept simulated balances and activity: keep only the wallet.
      migrate: (old, version) => {
        const s = (old ?? {}) as Partial<State>;
        return version < 2 ? { wallet: s.wallet ? { ...s.wallet, deployTx: null } : null, agent: null, score: initial.score } : s;
      },
      partialize: ({ wallet, agent, score }) => ({ wallet, agent, score }),
    },
  ),
);

export function usd(n: number, digits = 2): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}
