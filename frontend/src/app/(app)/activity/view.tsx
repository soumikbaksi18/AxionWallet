"use client";

import Link from "next/link";
import { useState } from "react";
import { FeedDetail, FeedRow } from "@/components/app/feed";
import { PopupActivity } from "@/components/popup/activity";
import { Stat } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { ago, useApi, useMergedDecisions, useNow } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { ATLAS } from "@/lib/policy";
import { useExtensionSurface } from "@/lib/surface";
import type { Agent, ChainTx, Decision } from "@/lib/types";

type Filter = "all" | "executed" | "rejected" | "chain";

export default function ActivityPage() {
  return useExtensionSurface() ? <PopupActivity /> : <ActivityDesk />;
}

function ActivityDesk() {
  const list = useApi<Agent[]>("/agents", { every: 15_000 });
  const agents = list.data ?? [];
  const feed = useMergedDecisions(agents, 100);
  const txs = useApi<ChainTx[]>("/account/transactions", { every: 15_000 });
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<Decision | null>(null);

  const rows = filter === "all" ? feed : filter === "chain" ? [] : feed.filter((f) => f.verdict === filter);
  const executed = feed.filter((f) => f.verdict === "executed");
  const rejected = feed.filter((f) => f.verdict === "rejected");
  const atlasHits = rejected.filter((f) => f.code && ATLAS[f.code]).length;
  const onChain = feed.filter((f) => f.data?.tx).length;

  return (
    <div className="mx-auto max-w-[1100px]">
      <div className="rise flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow">Activity</p>
          <h1 className="display mt-4 text-[clamp(38px,4.6vw,64px)]">
            Every attempt, <span className="serif">on the record.</span>
          </h1>
        </div>
        <div className="seg">
          {(["all", "executed", "rejected", "chain"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className="capitalize">
              {f === "chain" ? "transactions" : f}
            </button>
          ))}
        </div>
      </div>

      <div className="rise mt-10 grid grid-cols-2 gap-8 md:grid-cols-4" style={{ animationDelay: "80ms" }}>
        <Stat label="Executed" value={executed.length} sub="paper and on-chain" />
        <Stat label="Rejected" value={rejected.length} sub="refused by the policy" />
        <Stat label="ATLAS-flagged" value={atlasHits} sub="consistent with a known technique" />
        <Stat label="On-chain" value={onChain} sub="decisions with a transaction" />
      </div>

      <div className="panel rise mt-10 overflow-hidden" style={{ animationDelay: "140ms" }}>
        {filter === "chain" ? (
          txs.data?.length ? (
            txs.data.map((t) => (
              <div key={t.id} className="flex items-center gap-4 border-b border-white/[0.05] px-5 py-3.5 last:border-0">
                <span className={`chip chip-sq ${t.status === "confirmed" ? "chip-ok" : t.status === "failed" || t.status === "reverted" ? "chip-bad" : ""}`}>
                  {t.status}
                </span>
                <span className="flex-1 text-[14px]">{t.kind}</span>
                <span className="mono text-[11.5px] text-white/45" title={t.error ?? undefined}>
                  {t.hash ? short(t.hash, 10, 8) : (t.error?.slice(0, 60) ?? "—")}
                </span>
                <span className="mono w-16 text-right text-[10.5px] text-white/35">{ago(t.createdAt, now)}</span>
              </div>
            ))
          ) : (
            <p className="px-6 py-16 text-center text-[13px] text-white/45">No transactions yet.</p>
          )
        ) : rows.length ? (
          rows.map((f) => (
            <FeedRow
              key={`${f.agentId}-${f.id}`}
              item={f}
              onSelect={setSelected}
              selected={selected?.id === f.id}
              agentName={agents.length > 1 ? agents.find((a) => a.id === f.agentId)?.name : undefined}
            />
          ))
        ) : (
          <div className="grid place-items-center px-6 py-20 text-center">
            <p className="serif text-[28px] text-white/70">Nothing here yet.</p>
            <p className="mt-2 text-[13px] text-white/45">Create an agent and start it to fill the record.</p>
            <Link href="/agent" className="btn btn-primary mt-6">
              Open agents <Icon name="arrow-right" size={14} />
            </Link>
          </div>
        )}
      </div>

      {selected ? <FeedDetail item={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
