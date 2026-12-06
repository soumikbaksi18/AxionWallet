"use client";

import { useState } from "react";
import { FeedDetail } from "@/components/app/feed";
import { Icon } from "@/components/ui/icon";
import { ago, useApi, useMergedDecisions, useNow } from "@/lib/hooks";
import { short } from "@/lib/pq";
import type { Agent, ChainTx, Decision } from "@/lib/types";
import { DecisionRow, EmptyNote } from "./ui";

type Filter = "all" | "executed" | "rejected" | "chain";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "executed", label: "Executed" },
  { key: "rejected", label: "Blocked" },
  { key: "chain", label: "Txs" },
];

/** Every agent decision and account transaction, popup-sized. */
export function PopupActivity() {
  const list = useApi<Agent[]>("/agents", { every: 15_000 });
  const agents = list.data ?? [];
  const feed = useMergedDecisions(agents, 60);
  const txs = useApi<ChainTx[]>("/account/transactions", { every: 15_000 });
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<Decision | null>(null);

  const rows = filter === "all" ? feed : feed.filter((f) => f.verdict === filter);
  const counts = {
    all: feed.length,
    executed: feed.filter((f) => f.verdict === "executed").length,
    rejected: feed.filter((f) => f.verdict === "rejected").length,
    chain: txs.data?.length ?? 0,
  };

  return (
    <div className="pop-stack">
      <div className="seg w-full">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className="flex-1 !px-1">
            {f.label}
            <span className="mono ml-1 text-[10px] text-white/35">{counts[f.key]}</span>
          </button>
        ))}
      </div>

      <section key={filter} className="pop-card pop-card-flat ext-view">
        {filter === "chain" ? (
          txs.data?.length ? (
            txs.data.slice(0, 30).map((t) => (
              <div key={t.id} className="pop-row !cursor-default">
                <span
                  className={`pop-dot-icon ${
                    t.status === "confirmed" ? "bg-[rgba(56,217,255,.1)] text-[var(--cyan)]" : t.status === "reverted" || t.status === "failed" ? "bg-[rgba(255,90,131,.1)] text-[#ff8aa6]" : "bg-white/[0.05] text-white/55"
                  }`}
                >
                  <Icon name={t.status === "confirmed" ? "check" : t.status === "reverted" || t.status === "failed" ? "x" : "refresh"} size={13} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] capitalize">{t.kind.replace(/[_-]/g, " ")}</span>
                  <span className="mono mt-0.5 block truncate text-[10.5px] text-white/40">
                    {t.hash ? short(t.hash, 8, 6) : (t.error ?? t.status)}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  <span className="mono text-[10.5px] text-white/55">{t.status}</span>
                  <span className="mono text-[10px] text-white/35" suppressHydrationWarning>
                    {ago(t.createdAt, now)}
                  </span>
                </span>
              </div>
            ))
          ) : (
            <EmptyNote title="No transactions." body="Deploys, swaps and agent records show up here once they're sent." />
          )
        ) : rows.length ? (
          rows.map((f) => (
            <DecisionRow key={`${f.agentId}-${f.id}`} item={f} onSelect={setSelected} agentName={agents.length > 1 ? agents.find((x) => x.id === f.agentId)?.name : undefined} />
          ))
        ) : (
          <EmptyNote
            title={filter === "rejected" ? "Nothing blocked." : "Quiet so far."}
            body={filter === "rejected" ? "When the policy refuses a trade, the rule and its reason land here." : "Every plan, trade and refusal lands here with its reason."}
          />
        )}
      </section>

      {selected ? <FeedDetail item={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
