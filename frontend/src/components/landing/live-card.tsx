"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/icon";

const EVENTS = [
  {
    kind: "rejected",
    label: "Rejected on-chain",
    title: "Swap $40 USDC → WETH to 0x7e1…",
    note: "Recipient is not this account · consistent with AML.T0051",
  },
  {
    kind: "executed",
    label: "Executed",
    title: "Swap $8.40 USDC → WETH via Uniswap v4",
    note: "24h vol 3.8% · DCA size 0.6× · fee 0.05%",
  },
  {
    kind: "rejected",
    label: "Rejected on-chain",
    title: "Swap $25 USDC → PEPE",
    note: "Token not on the whitelist · consistent with AML.T0051",
  },
  {
    kind: "executed",
    label: "Score finalized",
    title: "trader.alice.axion.eth reached Tier A",
    note: "Bond unchallenged for 1h · axion.score written to ENS",
  },
] as const;

export function LiveCard() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % EVENTS.length), 4800);
    return () => clearInterval(t);
  }, []);
  const e = EVENTS[i];
  return (
    <div className="glass w-full max-w-[340px] overflow-hidden rounded-[6px]" aria-live="polite">
      <div className="h-[2px] bg-white/10">
        <div key={i} className="h-full origin-left bg-[var(--blue-hi)]" style={{ animation: "progress 4.8s linear both" }} />
      </div>
      <div className="p-3.5">
        <div className="flex items-center justify-between">
          <span className={`inline-flex items-center gap-1.5 text-[11px] ${e.kind === "rejected" ? "text-[#ff8aa6]" : "text-[var(--cyan)]"}`}>
            <span className="dot dot-pulse" />
            {e.label}
          </span>
          <span className="mono text-[10px] tracking-[0.12em] text-white/40 uppercase">Sepolia · live demo</span>
        </div>
        <div key={`t${i}`} className="rise mt-2.5 flex items-end justify-between gap-4">
          <div>
            <p className="text-[13.5px] leading-snug text-white">{e.title}</p>
            <p className="mt-1 text-[11.5px] leading-snug text-white/45">{e.note}</p>
          </div>
          <Link href="/verify" className="btn btn-dark btn-sq shrink-0" aria-label="Open verifier">
            <Icon name="arrow-right" size={14} />
          </Link>
        </div>
      </div>
    </div>
  );
}
